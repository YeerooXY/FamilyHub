namespace FamilyHub.Client.Core;

/// <summary>How a done set compares with its plan. None: nothing was planned for it.</summary>
public enum SetOutcome { None, Less, Met, More, Record }

/// <summary>One set as the Fitness screens draw it: its difficulty colour (LiftEstimates) and how it compares with the plan.</summary>
public sealed record GradedSet(LoggedSet Set, string Intensity, SetOutcome Outcome);

public static class SetOutcomes
{
    /// <summary>
    /// Less, as planned or more. Reps inside a planned range are as planned. When the weight and the reps moved in opposite
    /// directions (heavier for fewer reps), the estimated one-rep max decides (weight times seconds for timed work), and within 2 percent counts as planned.
    /// </summary>
    public static SetOutcome Of(LoggedSet set, bool timed = false)
    {
        if (set.Goal is not { } goal) return SetOutcome.None;
        if (set.Reps == 0 && goal.Reps > 0) return SetOutcome.Less;
        var weight = Math.Abs(set.Kg - goal.Kg) < 0.01 ? 0 : Math.Sign(set.Kg - goal.Kg);
        var reps = set.Reps < goal.Reps ? -1 : set.Reps > (goal.MaxReps ?? goal.Reps) ? 1 : 0;
        if (weight * reps >= 0) return (weight + reps) switch { < 0 => SetOutcome.Less, 0 => SetOutcome.Met, _ => SetOutcome.More };
        if (timed) return Side(set.Kg * set.Reps, goal.Kg * (goal.MaxReps ?? goal.Reps));
        double planned = goal.Kg * (1 + (goal.MaxReps ?? goal.Reps) / 30.0), done = set.Kg * (1 + set.Reps / 30.0);
        return Side(done, planned);
    }

    static SetOutcome Side(double done, double planned) => Math.Abs(done - planned) <= planned * 0.02 ? SetOutcome.Met : done > planned ? SetOutcome.More : SetOutcome.Less;

    /// <summary>
    /// Every set of an exercise with its colour and outcome. A set is a record when it is heavier than
    /// <paramref name="heaviestKg"/>, the heaviest weight before this workout, and than the working sets before it, as the workout
    /// celebrates it (WorkoutStage.Heaviest): in the first workout of an exercise the first working set has nothing to beat, a heavier one after it does.
    /// </summary>
    public static IReadOnlyList<GradedSet> Grade(IEnumerable<LoggedSet> sets, double max, double? heaviestKg, bool timed = false)
    {
        var graded = new List<GradedSet>();
        var best = max;
        foreach (var set in sets)
        {
            if (set.Warmup) { graded.Add(new(set, "warmup", Of(set, timed))); continue; }
            var intensity = RepRecord(set.ToLiftSet(), best, heaviestKg, timed) ? "pr" : LiftEstimates.WorkingIntensity(set.Kg, timed ? 0 : max, set.Reps > 0 ? heaviestKg : null);
            graded.Add(new(set, intensity, intensity == "pr" ? SetOutcome.Record : Of(set, timed)));
            if (set.Reps <= 0) continue;
            // A longer carry with a lighter weight never stands in the way of a record at the new weight.
            if (timed && set.Kg > (heaviestKg ?? 0) + 1e-9) best = 0;
            if (timed && heaviestKg is { } top && set.Kg < top - 1e-9) continue;
            heaviestKg = Math.Max(heaviestKg ?? set.Kg, set.Kg);
            best = Math.Max(best, TimedSets.Score(set.ToLiftSet(), timed));
        }
        return graded;
    }

    /// <summary>
    /// A record at the heaviest weight so far: the same weight for more (reps plus reps left) than any set before, so its estimated
    /// max beats <paramref name="bestMax"/> (owner, 21 Dec 2026: 25 kg x 14 after a first-ever 25 kg x 8 is a record too).
    /// </summary>
    public static bool RepRecord(LiftSet done, double? bestMax, double? heaviestKg, bool timed = false) =>
        done.Reps > 0 && heaviestKg is > 0 && Math.Abs(done.WeightKg - heaviestKg.Value) < 1e-9 && bestMax is > 0
        && TimedSets.Score(done, timed) > bestMax.Value * 1.005;
}
