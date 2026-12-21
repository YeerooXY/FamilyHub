using FamilyHub.Client.Core;
using Microsoft.JSInterop;

namespace FamilyHub.App.Components;

/// <summary>
/// Timed sets (holds, carries, jump rope, battle ropes). Start gives five seconds to take position, then the ring fills over the
/// planned time. Beeps count down to the start and mark the time, so the phone can stay out of sight, and the clock runs on until Stop.
/// </summary>
public partial class WorkoutStage
{
    const int LeadSeconds = 5;
    // When the set's time starts; in the future while the lifter gets ready.
    DateTimeOffset? holdFrom;
    int held;
    // Start set during a rest starts the clock at once, so "Rest over" stays away.
    bool reached, skippedRest;

    bool Weighted => ExerciseCatalog.Find(ExerciseId)?.Weighted != false || !Workout.Timed;
    int Lead => holdFrom is { } from ? (int)Math.Max(0, Math.Ceiling((from - Now).TotalSeconds)) : 0;
    int HoldSeconds => holdFrom is { } from ? (int)Math.Clamp((Now - from).TotalSeconds, 0, WorkoutSession.MaxSeconds) : 0;
    double HoldShare(int target) => Lead > 0 ? 1 - (double)Lead / LeadSeconds : Math.Clamp((double)HoldSeconds / Math.Max(1, target), 0, 1);

    string PrimaryLabel => Phase == "rest" ? "Start set" : !Workout.Timed ? "Set done" : holdFrom is null ? "Start" : Lead > 0 ? "Cancel" : "Stop";

    void StartHold()
    {
        holdFrom = DateTimeOffset.UtcNow.AddSeconds(LeadSeconds);
        reached = false;
        restEnded = null;
        _ = Beeps(true);
    }

    /// <summary>The main button outside a rest: starts the clock, calls the start off, or stops the set. True when the set has a time to log.</summary>
    bool StopHold()
    {
        if (holdFrom is not { } from) { StartHold(); return false; }
        held = HoldSeconds;
        holdFrom = null;
        _ = Beeps(false);
        if (held == 0) return false;
        setStarted = from;
        return true;
    }

    void HoldTick()
    {
        if (holdFrom is null || reached || Workout.Target is not { } target || HoldSeconds < target.Reps) return;
        reached = true;
        _ = Buzz(400);
    }

    // Ticks before the start (or the end) and a tone at each, on the audio clock so a throttled timer never delays them.
    async Task Beeps(bool on)
    {
        try
        {
            if (!on || holdFrom is not { } from || Workout.Target is not { } target) { await JS.InvokeVoidAsync("familyhub.beep.cancel"); return; }
            var start = (from - DateTimeOffset.UtcNow).TotalSeconds;
            if (start > 0) await JS.InvokeVoidAsync("familyhub.beep.schedule", start, new[] { new[] { 0.0, 1 }, new[] { (double)target.Reps, 1 } });
            else if (start + target.Reps > 0) await JS.InvokeVoidAsync("familyhub.beep.schedule", start + target.Reps, new[] { new[] { 0.0, 1 } });
        }
        catch (Exception unexpected) { if (!disposed) Session.Report("fitness", "workout_stage_beeps", unexpected); }
    }
}
