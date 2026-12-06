namespace FamilyHub.Client.Core;

/// <summary>Where a runner stands on the beep-test ladder: the current rung and how many early stops in a row they have had.</summary>
public sealed record LadderProgress(int Rung = 1, int EarlyStops = 0);

/// <summary>
/// The beep-test ladder. Rung 1 is the gentle plan (0.10 km/h per level, 22 levels, 10.1 km/h at the end). Each rung up
/// adds 0.02 km/h to the step until rung 21 (0.50 km/h per level), whose first 20 levels are the NETFIT recording
/// (17.5 km/h at level 20). Rungs 22 to 24 add levels 23 to 25 and finish at the treadmill's 20 km/h. Finishing a rung
/// moves up one. Stopping early keeps the rung. A second early stop in a row, before halfway through the plan, moves down one.
/// </summary>
public static class NetfitLadder
{
    public const int Rungs = 24;

    public static BeepTestPlan Plan(int rung)
    {
        rung = Math.Clamp(rung, 1, Rungs);
        var step = Math.Round(0.10 + Math.Min(rung, 21) * 0.02 - 0.02, 2);
        var ceiling = rung <= 21 ? 22 : 22 + (rung - 21);
        return new BeepTestPlan(StepKmh: step, CeilingLevel: ceiling);
    }

    public static double PeakKmh(int rung) { var plan = Plan(rung); return plan.SpeedKmh(plan.CeilingLevel); }

    /// <summary>Where a runner stands after a list of attempts, oldest first.</summary>
    public static LadderProgress Fold(IEnumerable<BeepAttempt> oldestFirst) => oldestFirst.Aggregate(new LadderProgress(), After);

    /// <summary>The ladder after an attempt on the progress's current rung.</summary>
    public static LadderProgress After(LadderProgress progress, BeepAttempt attempt)
    {
        var plan = Plan(progress.Rung);
        if (attempt.StoppedBy == BeepStop.Ceiling) return new(Math.Min(Rungs, progress.Rung + 1), 0);
        var early = attempt.Level - 1 < plan.CeilingLevel / 2.0;
        if (!early) return progress with { EarlyStops = 0 };
        var count = progress.EarlyStops + 1;
        return count >= 2 ? new(Math.Max(1, progress.Rung - 1), 0) : progress with { EarlyStops = count };
    }
}
