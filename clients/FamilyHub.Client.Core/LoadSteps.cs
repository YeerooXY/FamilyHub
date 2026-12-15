namespace FamilyHub.Client.Core;

/// <summary>
/// How far a weight moves. A step up is a share of the working weight, 2.5 percent on big lifts and 5 percent on small ones,
/// rounded up to the next weight the lifter can load: a 200 kg deadlift goes up 5 kg, a 60 kg squat 2.5 kg, a 20 kg curl
/// 1 to 2.5 kg depending on the dumbbells. Without known weights, loads sit on a 2.5 kg grid. When the next loadable weight is
/// much heavier (a 5 kg lateral raise whose next dumbbell is 7.5 kg), the plan adds reps first (<see cref="LiftProgression"/>).
/// </summary>
public static class LoadSteps
{
    public const double CompoundShare = 0.025, IsolationShare = 0.05, Grid = 2.5;

    public static double Share(Exercise? exercise) => exercise is { Compound: false } ? IsolationShare : CompoundShare;

    /// <summary>The lightest loadable weight at least <paramref name="share"/> heavier; the heaviest owned weight when none is that heavy.</summary>
    public static double Up(double kg, IReadOnlyList<double>? weights, double share, double grid = Grid)
    {
        var target = kg * (1 + share);
        if (weights is not { Count: > 0 }) return Math.Max(grid, Math.Ceiling(target / grid - 1e-9) * grid);
        var heavier = weights.Where(weight => weight > kg + 1e-9).ToList();
        return heavier.Count == 0 ? kg : heavier.Where(weight => weight >= target - 1e-9).DefaultIfEmpty(heavier.Max()).Min();
    }

    /// <summary>The heaviest loadable weight at or below <paramref name="kg"/>; the lightest when all are heavier.</summary>
    public static double Down(double kg, IReadOnlyList<double>? weights, double grid = Grid) => weights is { Count: > 0 }
        ? weights.Where(weight => weight <= kg + 1e-9).DefaultIfEmpty(weights[0]).Max()
        : Math.Max(grid, Math.Floor(kg / grid + 1e-9) * grid);

    /// <summary>The loadable weight closest to <paramref name="kg"/>, the lighter one on a tie.</summary>
    public static double Nearest(double kg, IReadOnlyList<double>? weights, double grid = Grid) => weights is { Count: > 0 }
        ? weights.OrderBy(weight => Math.Abs(weight - kg)).ThenBy(weight => weight).First()
        : Math.Max(grid, Math.Round(kg / grid, MidpointRounding.AwayFromZero) * grid);
}
