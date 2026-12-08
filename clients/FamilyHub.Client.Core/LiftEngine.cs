namespace FamilyHub.Client.Core;

/// <summary>One logged set: the weight lifted, the reps done and the reps the lifter felt they had left (reps in reserve).</summary>
public sealed record LiftSet(double WeightKg, int Reps, int Rir);

/// <summary>What the app proposes for the next set.</summary>
public sealed record SetTarget(double WeightKg, int Reps, int Rir);

/// <summary>
/// Set-by-set load selection for weight training. Every logged set gives an estimate of the heaviest single rep
/// (Epley: weight x (1 + reps to failure / 30), where reps to failure = reps + RIR). The next set is the weight that
/// would take the target reps at the target RIR, rounded to the weights the lifter owns. Doing more than planned or
/// leaving more in reserve raises the estimate; missing reps lowers it.
/// </summary>
public sealed record LiftEngine(double IncrementKg = 2.5, int TargetReps = 8, int TargetRir = 2, int MaxSets = 5)
{
    public static double EstimatedMax(LiftSet set) => set.WeightKg * (1 + (set.Reps + LiftProgression.Reserve(set.Rir)) / 30.0);

    /// <summary>The estimate after a set. A previous estimate (from earlier sessions) counts for 30 percent, the set just done for 70.</summary>
    public static double Blend(LiftSet latest, double? previousMax) =>
        previousMax is { } before ? 0.7 * EstimatedMax(latest) + 0.3 * before : EstimatedMax(latest);

    public double Round(double kg) => Math.Max(IncrementKg, Math.Round(kg / IncrementKg, MidpointRounding.AwayFromZero) * IncrementKg);

    public double WeightFor(double max, int reps, int rir) => Round(max / (1 + (reps + rir) / 30.0));

    /// <summary>
    /// The next set after the one just logged. A set that hits the goal (target reps with at least 1 rep left) keeps its weight,
    /// one with 2 reps or 2 reps in reserve to spare moves up one step, and a missed set follows the estimate, never heavier.
    /// </summary>
    public SetTarget Next(LiftSet latest, double? previousMax = null)
    {
        var reserve = LiftProgression.Reserve(latest.Rir);
        var estimated = WeightFor(Blend(latest, previousMax), TargetReps, TargetRir);
        var weight = latest.Reps < TargetReps ? Math.Min(estimated, latest.WeightKg)
            : latest.Reps >= TargetReps + 2 || reserve >= TargetRir + 2 ? Round(latest.WeightKg + IncrementKg)
            : reserve >= 1 ? latest.WeightKg : Math.Min(estimated, latest.WeightKg);
        return new(weight, TargetReps, TargetRir);
    }

    public SetTarget First(double max) => new(WeightFor(max, TargetReps, TargetRir), TargetReps, TargetRir);

    /// <summary>Warmup sets ramping to the working weight, rounded to owned weights, always lighter than the working set.</summary>
    public IReadOnlyList<LiftSet> Warmups(double workingKg)
    {
        var sets = new List<LiftSet>();
        foreach (var (share, reps) in new[] { (0.55, 6), (0.75, 5), (0.90, 3) })
        {
            var weight = Round(workingKg * share);
            if (weight < workingKg && (sets.Count == 0 || weight > sets[^1].WeightKg)) sets.Add(new(weight, reps, 4));
        }
        return sets;
    }

    /// <summary>True when the session has done enough: the set limit, reps falling by 2 from the first set, or the estimate dropping over 5 percent.</summary>
    public bool ShouldStop(IReadOnlyList<LiftSet> working)
    {
        if (working.Count >= MaxSets) return true;
        if (working.Count < 2) return false;
        var best = working.Max(EstimatedMax);
        return working[0].Reps - working[^1].Reps >= 2 && Math.Abs(working[^1].WeightKg - working[0].WeightKg) < 0.01
            || EstimatedMax(working[^1]) < best * 0.95;
    }
}
