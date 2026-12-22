namespace FamilyHub.Client.Core;

/// <summary>
/// Strength shown on one lift says something about its neighbours: someone who benches 80 kg does not start the floor press like a
/// beginner. Logged lifts are compared with their starting estimate, and the middle of those ratios scales the estimate of lifts
/// of the same kind that were never logged, or not for more than <see cref="LiftProgression.BreakDays"/> days while the muscles
/// kept training. A tenth comes off, because people differ from lift to lift and a first weight should err light.
/// </summary>
public static class LiftCarry
{
    public const double Share = 0.9;
    const int RecentDays = 63;
    const double MostScale = 2.2;

    static string Kind(Exercise exercise) => exercise switch
    {
        { Category: "hinge" or "traps" } => "hinge",
        { Group: "chest", Category: "fly" } => "fly",
        { Group: "chest" } => "chest",
        { Group: "shoulders", Category: "press" } => "overhead",
        { Group: "shoulders" } => "raise",
        { Group: "arms", Category: "triceps", Compound: true } => "chest",
        { Group: "legs", Compound: true } => "legs",
        { Group: "legs" } => "legs-" + exercise.Category,
        { Group: "back" } => "back",
        _ => exercise.Category
    };

    static string? Neighbour(string kind) => kind switch { "chest" => "overhead", "overhead" => "chest", "legs" => "hinge", "hinge" => "legs", _ => null };

    // The number on a machine or a cable stack depends on its levers and pulleys, so it says nothing about free weights.
    static bool Stack(Exercise exercise) => exercise.Required.Any(need => need is "machine" or "legpress" or "cable" or "smith");

    /// <summary>Adds what the logged lifts say about the others to <paramref name="maxes"/>, which holds the logged ones.</summary>
    public static void Apply(Dictionary<string, double> maxes, IReadOnlyList<LiftLog> logs, Func<Exercise, double?> starting, DateTimeOffset now)
    {
        var shown = new List<(Exercise Exercise, double Scale, DateTimeOffset When)>();
        foreach (var mine in logs.Where(log => log.When <= now && !log.InSeconds && log.Working.Any(set => set.Reps > 0 && set.Kg > 0)).GroupBy(log => log.Exercise.Trim(), StringComparer.OrdinalIgnoreCase))
        {
            if (ExerciseCatalog.Named(mine.Key) is not { Weighted: true, Hold: false } exercise || starting(exercise) is not { } start || start <= 0) continue;
            var last = mine.Max(log => log.When);
            if (LiftProgression.Estimate(mine, last) is { } max) shown.Add((exercise, max / start, last));
        }
        foreach (var exercise in ExerciseCatalog.All.Where(exercise => exercise is { Weighted: true, Hold: false }))
        {
            var own = shown.FirstOrDefault(item => item.Exercise.Id == exercise.Id);
            if (own.Exercise is not null && (now - own.When).TotalDays <= LiftProgression.BreakDays) continue;
            if (starting(exercise) is not { } start || start <= 0) continue;
            var kind = Kind(exercise);
            List<double> Scales(string? of) => shown.Where(item => item.Exercise.Id != exercise.Id && Kind(item.Exercise) == of && (now - item.When).TotalDays <= RecentDays
                && (!Stack(item.Exercise) || Stack(exercise))).Select(item => item.Scale * LiftProgression.Retained((now - item.When).TotalDays)).Order().ToList();
            var scales = Scales(kind);
            if (scales.Count == 0 && Neighbour(kind) is { } near) scales = Scales(near);
            if (scales.Count == 0) continue;
            var carried = start * Math.Min(MostScale, (scales[(scales.Count - 1) / 2] + scales[scales.Count / 2]) / 2) * Share;
            maxes[exercise.Id] = own.Exercise is null ? carried : Math.Max(maxes.GetValueOrDefault(exercise.Id), carried);
        }
    }
}
