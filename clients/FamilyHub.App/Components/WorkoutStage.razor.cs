using FamilyHub.Client.Core;
using Microsoft.AspNetCore.Components;
using Microsoft.AspNetCore.Components.Web;
using Microsoft.JSInterop;

namespace FamilyHub.App.Components;

/// <summary>Timers, phases and dialogs of the full-screen workout. Pauses stop the set, rest and workout clocks alike.</summary>
public partial class WorkoutStage
{
    [Parameter, EditorRequired] public WorkoutSession Workout { get; set; } = default!;
    [Parameter, EditorRequired] public string ExerciseId { get; set; } = "";
    [Parameter] public string Title { get; set; } = "";
    [Parameter] public int Tone { get; set; }
    /// <summary>The lifter marked today "Feeling strong": the day's name burns like the Lift title.</summary>
    [Parameter] public bool Strong { get; set; }
    [Parameter] public double? BestMax { get; set; }
    /// <summary>The heaviest weight logged before today; lifting more is a personal record.</summary>
    [Parameter] public double? HeaviestKg { get; set; }
    [Parameter] public int RestSeconds { get; set; } = 90;
    [Parameter] public double Increment { get; set; } = 2.5;
    /// <summary>Resting kcal per hour (MET 1) for the lifter; sets burn this times 5 for compound lifts, 3.5 otherwise.</summary>
    [Parameter] public double MetHour { get; set; } = 70;
    /// <summary>The workout so far, before this exercise: when it started, seconds spent paused and calories burned.</summary>
    [Parameter] public DateTimeOffset Started { get; set; } = DateTimeOffset.UtcNow;
    [Parameter] public double PausedBefore { get; set; }
    [Parameter] public double KcalBefore { get; set; }
    [Parameter] public string? NextName { get; set; }
    [Parameter] public bool Saving { get; set; }
    [Parameter] public string? SaveStatus { get; set; }
    [Parameter] public Func<LiftSet, int?, Task> Log { get; set; } = (_, _) => Task.CompletedTask;
    /// <summary>Leaving the exercise: "next", "finish" or "quit", with this exercise's calories and paused seconds.</summary>
    [Parameter] public EventCallback<(string How, double Kcal, double Paused)> Leave { get; set; }

    const int WarmupRestSeconds = 60;
    readonly DateTimeOffset opened = DateTimeOffset.UtcNow;
    readonly CancellationTokenSource ticks = new();
    DateTimeOffset setStarted = DateTimeOffset.UtcNow, restUntil = DateTimeOffset.MinValue;
    DateTimeOffset? pausedAt, setEnded, restEnded, restPausedAt;
    double pausedHere;
    // Which of the eight gym sayings shows when a rest runs out; each language has its own.
    const int RestSayings = 8;
    int restLength = 1, cheerKey, restSaying = 1;
    bool asking, paused, form, disposed, flip;
    LiftSet? record;
    DateTimeOffset recordAt;
    WorkoutMoments.Moment? cheer;
    string? focusNext = "wk-title";

    DateTimeOffset Now => pausedAt ?? DateTimeOffset.UtcNow;
    // A paused rest holds its time until it is resumed.
    DateTimeOffset RestNow => restPausedAt ?? Now;
    string Phase => Workout.IsFinished ? "done" : RestNow < restUntil ? "rest" : "set";
    double RestLeft => Math.Max(0, (restUntil - RestNow).TotalSeconds);
    double RestShare => Math.Clamp(RestLeft / restLength, 0, 1);
    double Active => Math.Max(0, (Now - opened).TotalSeconds - pausedHere);
    double Elapsed => Math.Max(0, (Now - Started).TotalSeconds - PausedBefore - pausedHere);
    bool Compound => ExerciseCatalog.Find(ExerciseId)?.Compound == true;
    double Kcal => KcalBefore + MetHour * (Compound ? 5.0 : 3.5) * Active / 3600.0;
    int WarmupsDone => Workout.Sets.Count(set => set.Warmup);
    string Figure => $"fitness-icons/line-{ExerciseCatalog.Find(ExerciseId)?.Archetype ?? ExerciseId}.webp";
    /// <summary>For a moment after a rest runs out, "Rest over" shows where the ring was before the drawing returns.</summary>
    bool RestJustEnded => restEnded is { } ended && Now - ended < TimeSpan.FromSeconds(2.6);
    int? Bpm => Services.GetService(typeof(HeartRateSession)) is HeartRateSession { State: HeartRateState.Connected, Bpm: { } bpm } ? bpm : null;

    protected override void OnInitialized()
    {
        if (Services.GetService(typeof(HeartRateSession)) is HeartRateSession heart) heart.Changed += Refresh;
        _ = Tick();
    }

    async Task Tick()
    {
        try
        {
            using var timer = new PeriodicTimer(TimeSpan.FromSeconds(1));
            var resting = false;
            while (await timer.WaitForNextTickAsync(ticks.Token))
            {
                if (paused) continue;
                var now = Phase == "rest";
                // Rest over: the next set's clock starts, and the phone buzzes once.
                if (resting && !now)
                {
                    restEnded = setStarted = DateTimeOffset.UtcNow;
                    restSaying = NextSaying();
                    if (!asking) focusNext = "wk-set-done";
                    _ = Buzz(200);
                }
                resting = now;
                await InvokeAsync(StateHasChanged);
            }
        }
        catch (OperationCanceledException) { }
    }

    void Refresh() { if (!disposed) _ = InvokeAsync(StateHasChanged); }

    protected override async Task OnAfterRenderAsync(bool firstRender)
    {
        if (flip)
        {
            // The card's numbers travel to their places on "How did it go?".
            flip = false;
            try { await JS.InvokeVoidAsync("familyhub.flipNumbers", new[] { new[] { "wk-num-kg", "wk-sheet-kg" }, new[] { "wk-num-reps", "wk-sheet-reps" } }); } catch (Exception unexpected) { Session.Report("fitness", "workout_stage_unexpected_1", unexpected); }
        }
        if (focusNext is not { } target) return;
        focusNext = null;
        try { await JS.InvokeVoidAsync("familyhub.focus", target); } catch (Exception unexpected) { Session.Report("fitness", "workout_stage_unexpected_2", unexpected); }
    }

    void Primary()
    {
        if (Phase == "rest") { restUntil = DateTimeOffset.MinValue; restPausedAt = null; setStarted = DateTimeOffset.UtcNow; focusNext = "wk-set-done"; return; }
        // The set ends here: its time is measured to this tap and the rest starts now, while "How did it go?" is open.
        setEnded = DateTimeOffset.UtcNow;
        asking = true;
        flip = true;
    }

    /// <summary>Tapping the rest ring pauses the countdown (a break away from the bar) and tapping again resumes it.</summary>
    void ToggleRest()
    {
        if (restPausedAt is { } at)
        {
            var span = DateTimeOffset.UtcNow - at;
            restUntil += span;
            restPausedAt = null;
        }
        else restPausedAt = DateTimeOffset.UtcNow;
        focusNext = "wk-rest";
    }

    void CloseSheet() { asking = false; setEnded = null; focusNext = "wk-set-done"; }

    /// <summary>A planned working set that would beat the lifter's best estimated max wears the PR pill.</summary>
    bool PrAttempt(SetTarget target) => !Workout.IsWarmup && Heaviest is > 0 && target.WeightKg > Heaviest.Value + 1e-9;

    // The heaviest weight so far, including today's completed working sets, so a record is only celebrated once.
    double? Heaviest => Workout.Sets.Where(set => !set.Warmup && set.Reps > 0).Select(set => (double?)set.Kg).Append(HeaviestKg).Max();

    // After the record screen, the rest (or the finished exercise) follows.
    void RecordDone() { record = null; focusNext = Workout.IsFinished ? "wk-exercise" : "wk-set-done"; }

    async Task Logged(LiftSet set)
    {
        if (Workout.Target is not { } target) return;
        var warmup = Workout.IsWarmup;
        var ended = setEnded ?? DateTimeOffset.UtcNow;
        var seconds = (int)Math.Round((ended - setStarted).TotalSeconds);
        var moment = WorkoutMoments.Of(target, set, warmup, BestMax, Heaviest);
        asking = false;
        await Log(set, seconds);
        if (moment == WorkoutMoments.Moment.Record) (record, recordAt) = (set, Workout.Sets[^1].At ?? DateTimeOffset.Now);
        else if (moment != WorkoutMoments.Moment.None) _ = Cheer(moment);
        if (Workout.IsFinished) { focusNext = record is null ? "wk-exercise" : null; return; }
        restLength = warmup ? WarmupRestSeconds : Math.Max(15, RestSeconds);
        restUntil = ended.AddSeconds(restLength);
        restPausedAt = null;
        setEnded = null;
        // A rest that ran out while "How did it go?" was open still ends with "Rest over".
        restEnded = restUntil <= DateTimeOffset.UtcNow ? DateTimeOffset.UtcNow : null;
        if (restEnded is not null) restSaying = NextSaying();
        focusNext = record is null ? "wk-set-done" : null;
    }

    async Task Cheer(WorkoutMoments.Moment moment)
    {
        cheer = moment;
        cheerKey++;
        var key = cheerKey;
        _ = Buzz(moment == WorkoutMoments.Moment.Record ? 400 : 250);
        await Task.Delay(2400);
        if (disposed || key != cheerKey) return;
        cheer = null;
        await InvokeAsync(StateHasChanged);
    }

    async Task Buzz(int ms)
    {
        try { await JS.InvokeVoidAsync("navigator.vibrate", ms); } catch (Exception unexpected) { Session.Report("fitness", "workout_stage_unexpected_3", unexpected); }
    }

    void Pause() { if (paused) return; paused = true; pausedAt = DateTimeOffset.UtcNow; focusNext = "wk-resume"; }

    void Resume()
    {
        if (pausedAt is { } at)
        {
            // Paused time is left out of the set, the rest and the workout.
            var span = DateTimeOffset.UtcNow - at;
            pausedHere += span.TotalSeconds;
            setStarted += span;
            if (setEnded is { } ended) setEnded = ended + span;
            if (restPausedAt is { } held) restPausedAt = held + span;
            if (restUntil > at) restUntil += span;
        }
        pausedAt = null;
        paused = false;
        focusNext = "wk-back";
    }

    void PauseKey(KeyboardEventArgs args) { if (args.Key == "Escape") Resume(); }

    Task QuitWorkout() => LeaveAs("quit");
    Task Next() => Saving ? Task.CompletedTask : LeaveAs("next");
    Task End() => Saving ? Task.CompletedTask : LeaveAs("finish");

    Task LeaveAs(string how)
    {
        var pausedTotal = pausedHere + (pausedAt is { } at ? (DateTimeOffset.UtcNow - at).TotalSeconds : 0);
        return Leave.InvokeAsync((how, Kcal - KcalBefore, pausedTotal));
    }

    void OpenForm() { form = true; focusNext = "wk-form-close"; }
    void CloseForm() { form = false; focusNext = "wk-info"; }
    void FormKey(KeyboardEventArgs args) { if (args.Key == "Escape") CloseForm(); }

    /// <summary>
    /// A working-set dot is coloured by how hard the set is: logged sets by their weight, the current and coming sets by
    /// the current target, since the plan adapts after each set.
    /// </summary>
    string DotIntensity(int index, SetTarget current)
    {
        var done = Workout.Sets.Where(set => !set.Warmup).ToList();
        if (index < done.Count) return Grade(done[index].Kg, done.Take(index).Where(set => set.Reps > 0).Select(set => (double?)set.Kg).Append(HeaviestKg).Max());
        return Grade(current.WeightKg, Heaviest);
    }

    string Grade(double kg, double? heaviest) => heaviest is > 0 && kg > heaviest.Value + 1e-9 ? "pr" : LiftEstimates.Intensity(kg, BestMax ?? 0);

    // A different saying from the last one.
    int NextSaying() => (restSaying - 1 + Random.Shared.Next(1, RestSayings)) % RestSayings + 1;

    static string RirText(int rir) => WorkoutMoments.RirChoices.First(choice => choice.Rir == WorkoutMoments.RirChoice(rir)).Label;

    static string Clock(double seconds)
    {
        var span = TimeSpan.FromSeconds(Math.Ceiling(seconds));
        return span.TotalHours >= 1 ? span.ToString(@"h\:mm\:ss") : span.ToString(@"m\:ss");
    }

    static string DifficultyName(string intensity) => intensity switch
    {
        "warmup" => "Warm-up", "hard" => "Hard", "heavy" => "Heavy", "pr" => "PR", _ => "Moderate"
    };

    static string CheerText(WorkoutMoments.Moment moment) => moment switch
    {
        WorkoutMoments.Moment.Beat => "Better than planned!", _ => "Heavy lift done!"
    };

    public void Dispose()
    {
        disposed = true;
        ticks.Cancel();
        ticks.Dispose();
        if (Services.GetService(typeof(HeartRateSession)) is HeartRateSession heart) heart.Changed -= Refresh;
    }
}
