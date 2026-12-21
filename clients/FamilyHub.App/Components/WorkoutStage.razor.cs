using FamilyHub.Client.Core;
using Microsoft.AspNetCore.Components;
using Microsoft.AspNetCore.Components.Web;
using Microsoft.JSInterop;

namespace FamilyHub.App.Components;

/// <summary>How an exercise was left, its calories and paused seconds, and when the rest after its last set ends.</summary>
public sealed record StageLeft(string How, double Kcal, double Paused, DateTimeOffset RestUntil);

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
    /// <summary>The day's exercises for the overview sheet; empty for a single exercise.</summary>
    [Parameter] public IReadOnlyList<WorkoutOverviewRow> Overview { get; set; } = [];
    [Parameter] public bool Saving { get; set; }
    [Parameter] public string? SaveStatus { get; set; }
    [Parameter] public Func<LiftSet, int?, Task> Log { get; set; } = (_, _) => Task.CompletedTask;
    /// <summary>Corrects a logged set by its index; a finished exercise is saved again.</summary>
    [Parameter] public Func<int, LiftSet, Task> Correct { get; set; } = (_, _) => Task.CompletedTask;
    /// <summary>Leaving the exercise: "next", "finish" or "quit", with this exercise's calories, paused seconds and the end of its last rest.</summary>
    [Parameter] public EventCallback<StageLeft> Leave { get; set; }
    /// <summary>The rest after the exercise before this one, when it has not run out yet.</summary>
    [Parameter] public DateTimeOffset? RestUntil { get; set; }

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
    // The logged set open for correcting.
    int? editing;
    bool Sheet => asking || editing is not null;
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
    // The same drawing as the exercise's card on the lift screen (machines and dumbbell versions included).
    string Figure => ExerciseCatalog.Find(ExerciseId) is { } exercise ? FitnessExerciseCard.ArtFor(exercise) : $"fitness-icons/line-{ExerciseId}.webp";
    /// <summary>For a moment after a rest runs out, "Rest over" shows where the ring was before the drawing returns.</summary>
    bool RestJustEnded => restEnded is { } ended && Now - ended < TimeSpan.FromSeconds(2.6);
    int? Bpm => Services.GetService(typeof(HeartRateSession)) is HeartRateSession { FreshBpm: { } bpm } ? bpm : null;

    protected override void OnInitialized()
    {
        if (Services.GetService(typeof(HeartRateSession)) is HeartRateSession heart) heart.Changed += Refresh;
        if (RestUntil is { } until && until > opened)
        {
            restUntil = until;
            restLength = (int)Math.Ceiling((until - opened).TotalSeconds);
        }
        _ = Tick();
    }

    async Task Tick()
    {
        try
        {
            using var timer = new PeriodicTimer(TimeSpan.FromSeconds(1));
            var resting = Phase == "rest";
            while (await timer.WaitForNextTickAsync(ticks.Token))
            {
                if (paused) continue;
                HoldTick();
                var now = Phase == "rest";
                // Rest over: the next set's clock starts, and the phone buzzes once.
                if (resting && !now && !skippedRest)
                {
                    restEnded = setStarted = DateTimeOffset.UtcNow;
                    restSaying = NextSaying();
                    // An open sheet (muscles, form cues, overview) keeps focus; the rest ending only moves it on the bare stage.
                    if (!asking && !muscles && !form && !overview) focusNext = "wk-set-done";
                    _ = Buzz(200);
                }
                resting = now;
                skippedRest = false;
                await InvokeAsync(StateHasChanged);
            }
        }
        catch (OperationCanceledException) { }
    }

    void Refresh() { if (!disposed) _ = InvokeAsync(StateHasChanged); }

    protected override async Task OnAfterRenderAsync(bool firstRender)
    {
        // The screen stays on through the workout, as on a treadmill run, so the heart rate and the rest timer stay in view.
        if (firstRender) try { await JS.InvokeVoidAsync("familyhub.beep.keepAwake", true); } catch (Exception) { }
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
        StopCheer();
        if (Phase == "rest") { restUntil = DateTimeOffset.MinValue; restPausedAt = null; setStarted = DateTimeOffset.UtcNow; focusNext = "wk-set-done"; if (Workout.Timed) { skippedRest = true; StartHold(); } return; }
        if (Workout.Timed && !StopHold()) return;
        // The set ends here: its time is measured to this tap and the rest starts now, while "How did it go?" is open.
        setEnded = DateTimeOffset.UtcNow;
        asking = true;
        flip = !Workout.Timed;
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

    // The heaviest weight so far, including today's completed working sets, so a record is only celebrated once.
    double? Heaviest => Workout.Sets.Where(set => !set.Warmup && set.Reps > 0).Select(set => (double?)set.Kg).Append(HeaviestKg).Max();
    // The best estimated max so far, including today's working sets, so a rep record at the same weight counts once.
    double? BestSoFar => Workout.Sets.Where(set => !set.Warmup && set.Reps > 0).Where(set => !Workout.Timed || set.Kg > (Heaviest ?? 0) - 1e-9).Select(set => (double?)TimedSets.Score(set.ToLiftSet(), Workout.Timed)).Append(BestMax).Max();

    // After the record screen, the rest (or the finished exercise) follows.
    void RecordDone() { record = null; focusNext = Workout.IsFinished ? "wk-exercise" : "wk-set-done"; }

    async Task Logged(LiftSet set)
    {
        if (Workout.Target is not { } target) return;
        var warmup = Workout.IsWarmup;
        var ended = setEnded ?? DateTimeOffset.UtcNow;
        var seconds = (int)Math.Round((ended - setStarted).TotalSeconds);
        var moment = WorkoutMoments.Of(target, set, warmup, BestSoFar, Heaviest, Workout.Timed);
        asking = false;
        await Log(set, seconds);
        // "Better than planned" needs more than the day's plan too, not only more than a target lowered after a tired set.
        if (moment == WorkoutMoments.Moment.Beat && Workout.Sets.Count > 0 && SetOutcomes.Of(Workout.Sets[^1], Workout.Timed) is SetOutcome.Less or SetOutcome.Met) moment = WorkoutMoments.Moment.None;
        if (moment == WorkoutMoments.Moment.Record) (record, recordAt) = (set, Workout.Sets[^1].At ?? DateTimeOffset.Now);
        else if (moment != WorkoutMoments.Moment.None) _ = Cheer(moment);
        restLength = warmup ? WarmupRestSeconds : Math.Max(15, RestSeconds);
        restUntil = ended.AddSeconds(restLength);
        restPausedAt = null;
        setEnded = null;
        // The rest after the last set goes on in the next exercise.
        if (Workout.IsFinished) { focusNext = record is null ? "wk-exercise" : null; return; }
        // A rest that ran out while "How did it go?" was open still ends with "Rest over".
        restEnded = restUntil <= DateTimeOffset.UtcNow ? DateTimeOffset.UtcNow : null;
        if (restEnded is not null) restSaying = NextSaying();
        focusNext = record is null ? "wk-set-done" : null;
    }

    // Tapping the held card ends the celebration early, so Next shows at once.
    void SkipCheer() { if (Phase != "done" || cheer is null) return; StopCheer(); focusNext = "wk-exercise"; }

    void StopCheer() { cheer = null; cheerKey++; }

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

    /// <summary>
    /// The sets as plates: done ones by what was lifted and how it compares with the plan, the current one by its target and
    /// coming ones by the plan. Warm-ups that were skipped are left out.
    /// </summary>
    IReadOnlyList<WorkoutPlates.Plate> Plates(IReadOnlyList<string> intensities)
    {
        var done = WorkoutPlates.From(SetOutcomes.Grade(Workout.Sets, BestMax ?? 0, HeaviestKg, Workout.Timed));
        if (Workout.IsFinished) return done;
        var plates = done.Where(plate => plate.Warmup).ToList();
        if (Workout.IsWarmup)
            for (var at = WarmupsDone; at < Workout.Warmups.Count; at++)
                plates.Add(new("warmup", SetOutcome.None, Workout.Warmups[at].Reps, Workout.Warmups[at].WeightKg, true, at + 1, Done: false, Now: at == WarmupsDone));
        plates.AddRange(done.Where(plate => !plate.Warmup));
        for (var at = Workout.WorkingDone; at < Workout.PlannedSets; at++)
        {
            var now = !Workout.IsWarmup && at == Workout.WorkingDone && Workout.Target is not null;
            var (kg, reps) = now ? (Workout.Target!.WeightKg, Workout.Target.Reps) : (Workout.PlannedGoal.Kg, Workout.PlannedGoal.Reps);
            plates.Add(new(intensities[at], SetOutcome.None, reps, kg, false, at + 1, Done: false, Now: now));
        }
        return plates;
    }

    string SetName(int index)
    {
        var set = Workout.Sets[index];
        var number = Workout.Sets.Take(index + 1).Count(item => item.Warmup == set.Warmup);
        return L[set.Warmup ? "Warm-up {0}" : "Set {0}", number.ToString(System.Globalization.CultureInfo.InvariantCulture)].Value;
    }

    void OpenEdit(int index)
    {
        if (Saving || index >= Workout.Sets.Count) return;
        StopCheer();
        editing = index;
    }

    void CloseEdit()
    {
        var index = editing;
        editing = null;
        focusNext = index is { } at ? $"wk-plate-{at}" : "wk-exercise";
    }

    // A correction that makes the set heavier than any before shows the record screen for it.
    async Task Corrected(LiftSet set)
    {
        if (editing is not { } index || index >= Workout.Sets.Count) return;
        bool Record() => SetOutcomes.Grade(Workout.Sets, BestMax ?? 0, HeaviestKg, Workout.Timed)[index].Outcome == SetOutcome.Record;
        var was = Record();
        editing = null;
        await Correct(index, set);
        if (!was && index < Workout.Sets.Count && Record()) (record, recordAt) = (set, Workout.Sets[index].At ?? DateTimeOffset.Now);
        focusNext = record is null ? $"wk-plate-{index}" : null;
    }

    async Task Buzz(int ms)
    {
        try { await JS.InvokeVoidAsync("navigator.vibrate", ms); } catch (Exception unexpected) { Session.Report("fitness", "workout_stage_unexpected_3", unexpected); }
    }

    void Pause() { if (paused) return; paused = true; pausedAt = DateTimeOffset.UtcNow; focusNext = "wk-resume"; if (holdFrom is not null) _ = Beeps(false); }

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
            if (holdFrom is { } from) holdFrom = from + span;
        }
        pausedAt = null;
        paused = false;
        if (holdFrom is not null) _ = Beeps(true);
        focusNext = "wk-back";
    }

    void PauseKey(KeyboardEventArgs args) { if (args.Key == "Escape") Resume(); }

    Task QuitWorkout() => LeaveAs("quit");
    Task Next() => Saving ? Task.CompletedTask : LeaveAs("next");
    Task End() => Saving ? Task.CompletedTask : LeaveAs("finish");

    Task LeaveAs(string how)
    {
        var pausedTotal = pausedHere + (pausedAt is { } at ? (DateTimeOffset.UtcNow - at).TotalSeconds : 0);
        return Leave.InvokeAsync(new(how, Kcal - KcalBefore, pausedTotal, restUntil));
    }

    void OpenForm() { form = true; focusNext = "wk-form-close"; }
    void CloseForm() { form = false; focusNext = "wk-info"; }
    bool muscles, overview;
    int OverviewAt => Overview.ToList().FindIndex(row => row.State == WorkoutOverview.Current) + 1;
    void OpenOverview() { overview = true; focusNext = "wk-overview-close"; }
    void CloseOverview() { overview = false; focusNext = "wk-overview-open"; }
    void OpenMuscles() { muscles = true; focusNext = "wk-muscles-close"; }
    void CloseMuscles() { muscles = false; focusNext = "wk-muscles"; }
    void MusclesKey(KeyboardEventArgs args) { if (args.Key == "Escape") CloseMuscles(); }
    void FormKey(KeyboardEventArgs args) { if (args.Key == "Escape") CloseForm(); }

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
        if (holdFrom is not null) _ = Beeps(false);
        _ = JS.InvokeVoidAsync("familyhub.beep.keepAwake", false).AsTask().ContinueWith(_ => { }, TaskScheduler.Default);
        if (Services.GetService(typeof(HeartRateSession)) is HeartRateSession heart) heart.Changed -= Refresh;
    }
}
