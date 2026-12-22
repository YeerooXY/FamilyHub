namespace FamilyHub.Client.Core;

/// <summary>
/// Exercises measured in seconds: holds, carries, jump rope and battle ropes. Their sets keep the seconds where other lifts keep
/// reps (LiftLog.InSeconds), so the one-rep-max formulas never apply to them. A carry also has a weight: it goes up a step
/// after a session that reached the time in every set, and down one after a session well short of it.
/// </summary>
public static class TimedSets
{
    /// <summary>A set this far under its time is too heavy to repeat.</summary>
    public const double ShortShare = 0.75;

    /// <summary>The planned seconds of one set.</summary>
    public static int Seconds(Exercise exercise) => exercise.Id == "jump-rope" ? 60 : exercise.Loaded ? 40 : 30;

    /// <summary>The first hold for this lifter: shorter when the strength check says a plank lasts under 15 or under 45 seconds.</summary>
    public static int Seconds(Exercise exercise, PlanContext? context) =>
        exercise is { Loaded: false, Conditioning: false } && context?.Strength?.TryGetValue("plank", out var answer) == true && answer < 2
            ? answer == 0 ? 15 : 25 : Seconds(exercise);

    /// <summary>The next hold: five seconds past the last one when every set reached it, up to a minute; the time reached when they fell short.</summary>
    public static int? NextSeconds(IEnumerable<LiftLog> logs, Exercise exercise)
    {
        if (logs.Where(log => log.InSeconds && !log.Light && log.Working.Any(set => set.Reps > 0)).MaxBy(log => log.When) is not { } last) return null;
        var held = last.Working.Min(set => set.Reps);
        return Math.Clamp((last.Working.All(set => set.Goal is null || set.Reps >= set.Goal.Reps) ? held + 5 : held) / 5 * 5, 10, Math.Max(StrengthProgress.SecondsToMoveUp, Seconds(exercise)));
    }

    /// <summary>What a set is compared by: weight times seconds for timed work, the estimated one-rep max otherwise.</summary>
    public static double Score(LiftSet set, bool timed) => timed ? set.WeightKg * set.Reps : LiftEngine.EstimatedMax(set);

    /// <summary>The longest timed set at the heaviest weight carried so far, as a score; null before the first timed one at that weight.</summary>
    public static double? Best(IEnumerable<LiftLog> logs)
    {
        var sets = logs.SelectMany(log => log.Working.Where(set => set.Reps > 0).Select(set => (Set: set, log.InSeconds))).ToList();
        if (sets.Count == 0) return null;
        var top = sets.Max(item => item.Set.Kg);
        return sets.Where(item => item.InSeconds && item.Set.Kg > 0 && item.Set.Kg > top - 0.01).Select(item => (double?)Score(item.Set.ToLiftSet(), true)).Max();
    }

    /// <summary>
    /// A first carry: about a quarter of body weight in each hand for an experienced lifter, less for a beginner, as the strength check
    /// scales other lifts.
    /// </summary>
    public static double StartingKg(double bodyKg, string sex, double levelScale) => Math.Round(bodyKg * 0.25 * levelScale * (sex == "female" ? 0.75 : 1), 1);

    /// <summary>The heaviest weight of the newest log, less the strength lost since; null without one.</summary>
    public static double? LastKg(IEnumerable<LiftLog> logs, DateTimeOffset now) =>
        logs.Where(log => log.When <= now && log.Working.Any(set => set.Reps > 0 && set.Kg > 0)).MaxBy(log => log.When) is { } last
            ? last.Working.Where(set => set.Reps > 0).Max(set => set.Kg) * LiftProgression.Retained((now - last.When).TotalDays) : null;

    /// <summary>The next weight for a carry, or null without a log. Sets logged in reps only show the weight, which stays.</summary>
    public static double? NextKg(IEnumerable<LiftLog> logs, DateTimeOffset now, int seconds, Func<double, double> up, Func<double, double> down)
    {
        var all = logs.Where(log => log.When <= now && log.Working.Any(set => set.Reps > 0 && set.Kg > 0)).OrderByDescending(log => log.When).ToList();
        if (all.Count == 0) return null;
        var last = all.FirstOrDefault(log => !log.Light) ?? all[0];
        var working = last.Working.Where(set => set.Kg > 0).ToList();
        var weight = working.Where(set => set.Reps > 0).Max(set => set.Kg);
        var away = LiftProgression.Retained((now - all[0].When).TotalDays);
        if (away < 1) return down(weight * away);
        if (!last.InSeconds) return weight;
        var top = working.Where(set => Math.Abs(set.Kg - weight) < 0.01).ToList();
        if (working.All(set => set.Reps >= seconds)) return up(weight);
        return top.Average(set => set.Reps) < seconds * ShortShare ? down(weight * LiftProgression.BackOff) : weight;
    }
}
