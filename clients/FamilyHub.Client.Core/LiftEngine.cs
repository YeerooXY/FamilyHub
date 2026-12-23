namespace FamilyHub.Client.Core;

/// <summary>One logged set: the weight lifted, the reps done and the reps the lifter felt they had left (reps in reserve).</summary>
public sealed record LiftSet(double WeightKg, int Reps, int Rir);

/// <summary>What the app proposes for the next set.</summary>
public sealed record SetTarget(double WeightKg, int Reps, int Rir);

/// <summary>
/// Set-by-set load selection for weight training. Every logged set gives an estimate of the heaviest single rep
/// (Epley: weight x (1 + reps to failure / 30), where reps to failure = reps + RIR). The next set is the weight that
/// would take the target reps at the target RIR, rounded to the weights the lifter owns (<paramref name="Weights"/>, or a grid
/// of <paramref name="IncrementKg"/> without them). Doing more than planned or leaving more in reserve raises the estimate;
/// missing reps lowers it. <paramref name="OnBody"/> says the weight is added to the lifter's own (a bench dip with 10 kg), <paramref name="Band"/> that it is a band's pull. A step up is <paramref name="StepShare"/> of the weight or more (<see cref="LoadSteps"/>).
/// </summary>
public sealed record LiftEngine(double IncrementKg = 2.5, int TargetReps = 8, int TargetRir = 2, int MaxSets = 5,
    IReadOnlyList<double>? Weights = null, double StepShare = LoadSteps.CompoundShare, bool OnBody = false, bool Band = false)
{
    public static double EstimatedMax(LiftSet set) => set.WeightKg * (1 + (set.Reps + LiftProgression.Reserve(set.Rir)) / 30.0);

    /// <summary>The estimate after a set. A previous estimate (from earlier sessions) counts for 30 percent, the set just done for 70.</summary>
    public static double Blend(LiftSet latest, double? previousMax) =>
        // A set stronger than the old estimate counts in full: fresh proof of strength is never averaged down (owner, 21 Dec 2026).
        previousMax is { } before ? Math.Max(EstimatedMax(latest), 0.7 * EstimatedMax(latest) + 0.3 * before) : EstimatedMax(latest);

    public double Round(double kg) => LoadSteps.Nearest(kg, Weights, IncrementKg);

    /// <summary>The next lighter weight the lifter can load, or the same when none is lighter.</summary>
    public double Lighter(double kg) => Weights is { Count: > 0 } ? Weights.Where(weight => weight < kg - 1e-9).DefaultIfEmpty(kg).Max()
        : Math.Min(kg, Math.Max(IncrementKg, kg - IncrementKg));

    /// <summary>The next heavier weight: at least <see cref="StepShare"/> heavier, on the loadable weights.</summary>
    public double Up(double kg) => LoadSteps.Up(kg, Weights, StepShare, IncrementKg);

    public double WeightFor(double max, int reps, int rir) => Round(max / (1 + (reps + rir) / 30.0));

    /// <summary>
    /// Whether the estimate allows a step up: at least <see cref="TargetReps"/> minus 2 reps to failure at the heavier weight, so
    /// one strong set never jumps a small lift to a far heavier dumbbell. The plan between sessions uses the same rule.
    /// </summary>
    public bool CanStep(double fromKg, double max) => Up(fromKg) is var up && up > fromKg + 1e-9 && up <= max / (1 + (TargetReps - LiftProgression.StepReserve) / 30.0) + 1e-9;

    /// <summary>
    /// The next set after the one just logged. A set that hits the goal (target reps with at least 1 rep left) keeps its weight,
    /// one with 2 reps or 2 reps in reserve to spare moves up one step when the estimate allows it, and a missed set follows the
    /// estimate, never heavier. A set that kept its weight with reps to spare ("3–4" left against a target of 2, or more reps
    /// than planned) asks for one more rep, up to the target plus 3, as the plan does between sessions (owner, 21 Dec 2026:
    /// 22.5 kg x 6 with 3–4 left set after set, and the app never asked for more).
    /// </summary>
    public SetTarget Next(LiftSet latest, double? previousMax = null)
    {
        var reserve = LiftProgression.Reserve(latest.Rir);
        // The body is most of the load, so the added weight says nothing about a one-rep max: a missed set keeps it and asks for the
        // reps the lifter showed, and it only gets lighter after a failed rep or when fewer than three are left.
        if (OnBody && latest.Reps < TargetReps)
            return new(latest.Rir < 0 || Shown(latest) < 3 ? Lighter(latest.WeightKg) : latest.WeightKg, Shown(latest), TargetRir);
        var max = Blend(latest, previousMax);
        var estimated = WeightFor(max, TargetReps, TargetRir);
        // A set taken to failure leaves the lifter tired: the next set goes a step lighter, or to the estimate if that is lighter still.
        if (latest.Rir < 0) return new(Math.Min(estimated, Lighter(latest.WeightKg)), TargetReps, TargetRir);
        var weight = latest.Reps < TargetReps ? Math.Min(estimated, latest.WeightKg)
            : (latest.Reps >= TargetReps + 2 || reserve >= TargetRir + 2) && CanStep(latest.WeightKg, max) ? Up(latest.WeightKg)
            : reserve >= 1 ? latest.WeightKg : Math.Min(estimated, latest.WeightKg);
        var spare = latest.Reps - TargetReps + reserve - TargetRir;
        var reps = latest.Reps >= TargetReps && spare >= 1.5 && Math.Abs(weight - latest.WeightKg) < 1e-9
            ? Math.Clamp(latest.Reps + 1, TargetReps, LiftProgression.TopReps(TargetReps)) : TargetReps;
        // No lighter weight to go to: the reps follow what the set showed (owner, 23 Dec 2026: 10 kg x 4 with 1–2 left was followed by 10 kg x 8).
        if (latest.Reps is > 0 && latest.Reps < TargetReps && weight > latest.WeightKg - 1e-9) reps = Shown(latest);
        return new(weight, reps, TargetRir);
    }

    // The reps to ask at the same weight after a set short of the target: the same again, one more with several left, one fewer after a set to the limit.
    int Shown(LiftSet latest)
    {
        var limit = latest.Reps + LiftProgression.Reserve(latest.Rir);
        return Math.Clamp((int)Math.Max(Math.Min(latest.Reps, Math.Floor(limit - 1)), Math.Floor(limit - TargetRir)), 1, TargetReps);
    }

    /// <summary>
    /// Whether the next set should try the next weight although the estimate holds it back: the set reached the planned reps with
    /// "5+" left. That answer only bounds the estimate from below, so 4 kg x 15 @5+ cannot tell 20 reps to failure from 40, and a
    /// lifter far stronger than the light weight would otherwise never leave it. One set at the next weight measures it.
    /// </summary>
    public bool Probe(LiftSet latest, double? previousMax) => latest.Reps >= TargetReps && latest.Rir >= WorkoutSession.MaxRirChoice
        && Up(latest.WeightKg) > latest.WeightKg + 1e-9 && !CanStep(latest.WeightKg, Blend(latest, previousMax));

    public SetTarget First(double max) => new(WeightFor(max, TargetReps, TargetRir), TargetReps, TargetRir);

    /// <summary>Warmup sets ramping to the working weight, rounded to owned weights, always lighter than the working set.</summary>
    public IReadOnlyList<LiftSet> Warmups(double workingKg)
    {
        // The body alone warms up for the same movement with weight added. A lighter band is no given.
        if (OnBody) return workingKg > 0 && !Band ? [new(0, 6, 4)] : [];
        var sets = new List<LiftSet>();
        foreach (var (share, reps) in new[] { (0.55, 6), (0.75, 5), (0.90, 3) })
        {
            var weight = Round(workingKg * share);
            if (weight < workingKg && (sets.Count == 0 || weight > sets[^1].WeightKg)) sets.Add(new(weight, reps, 4));
        }
        return sets;
    }

    /// <summary>
    /// True when the session has done enough: the set limit, reps falling by 2 from the first set, or the estimate dropping over 5
    /// percent. A set with 5+ left only bounds the estimate from below, so it never counts as a drop.
    /// </summary>
    public bool ShouldStop(IReadOnlyList<LiftSet> working)
    {
        if (working.Count >= MaxSets) return true;
        if (working.Count < 2) return false;
        var best = working.Max(EstimatedMax);
        return working[0].Reps - working[^1].Reps >= 2 && Math.Abs(working[^1].WeightKg - working[0].WeightKg) < 0.01
            || working[^1].Rir < WorkoutSession.MaxRirChoice && EstimatedMax(working[^1]) < best * 0.95;
    }
}
