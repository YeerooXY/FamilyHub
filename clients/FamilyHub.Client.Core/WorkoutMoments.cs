namespace FamilyHub.Client.Core;

/// <summary>What the "How did it go?" sheet offers, and which finished sets earn a celebration.</summary>
public static class WorkoutMoments
{
    /// <summary>
    /// Reps in reserve as five choices. Each stores its lowest value, so an estimate never runs ahead of the lifter. "Failed" (stored
    /// as -1) is a set taken to failure: the last rep was tried and did not go up, which 0 ("nothing left, stopped") cannot tell
    /// apart (owner, 21 Dec 2026).
    /// </summary>
    public const int Failure = -1;
    public static readonly IReadOnlyList<(int Rir, string Label)> RirChoices = [(Failure, "Failed"), (0, "0"), (1, "1–2"), (3, "3–4"), (5, "5+")];

    /// <summary>The choice a planned or logged RIR falls into.</summary>
    public static int RirChoice(int rir) => rir < 0 ? Failure : rir == 0 ? 0 : rir <= 2 ? 1 : rir <= 4 ? 3 : 5;

    public enum Moment { None, Heavy, Beat, Record }

    /// <summary>
    /// A working set earns a moment when its weight is above the heaviest the lifter has lifted (Record), does more reps or more weight
    /// than planned (Beat), or completes a heavy set, from 88 percent of the max, as planned (Heavy). Warm-ups and failed
    /// lifts earn none.
    /// </summary>
    public static Moment Of(SetTarget target, LiftSet done, bool warmup, double? bestMax, double? heaviestKg, bool timed = false)
    {
        if (warmup || done.Reps <= 0) return Moment.None;
        var max = LiftEngine.EstimatedMax(done);
        if (heaviestKg is > 0 && done.WeightKg > heaviestKg.Value + 1e-9 || SetOutcomes.RepRecord(done, bestMax, heaviestKg, timed)) return Moment.Record;
        if (done.Reps > target.Reps && done.WeightKg >= target.WeightKg - 1e-9 || done.WeightKg > target.WeightKg + 1e-9 && done.Reps >= target.Reps)
            return Moment.Beat;
        if (timed) return Moment.None;
        var reference = bestMax is > 0 ? bestMax.Value : max;
        return done.Reps >= target.Reps && LiftEstimates.Intensity(done.WeightKg, reference) == "heavy" ? Moment.Heavy : Moment.None;
    }
}
