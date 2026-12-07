namespace FamilyHub.Client.Core;

/// <summary>One bar the lifter owns: its kind (barbell, EZ curl bar, trap bar) and its weight. A kind can be owned several times.</summary>
public readonly record struct OwnedBar(string Id, double Kg);

/// <summary>
/// The weights the lifter owns, counted: the bar, how many plates of each size and how many dumbbells of each weight.
/// Plates load in pairs, one on each side, so an odd plate is left over. A single dumbbell allows one-arm work only;
/// exercises marked Pair need two dumbbells of the same weight.
/// </summary>
public sealed record KitInventory(double Bar, IReadOnlyDictionary<double, int> Plates, IReadOnlyDictionary<double, int> Dumbbells,
    IReadOnlyList<OwnedBar>? Bars = null)
{
    /// <summary>The kinds of bar, with the weight a gym bar of that kind usually has.</summary>
    public static readonly IReadOnlyList<(string Id, string Name, double Kg)> BarKinds =
        [("barbell", "Barbell", 20), ("ez-bar", "EZ curl bar", 10), ("trap-bar", "Trap bar", 25), ("swiss-bar", "Swiss bar", 15), ("safety-bar", "Safety squat bar", 30)];

    public const int MaxLoads = 400;

    /// <summary>
    /// Usable sleeve length per side in millimetres, collar left room: about 380 on a 20 kg bar and 290 on a 15 kg bar.
    /// Plate widths are typical cast-iron Olympic plates; a plate size not listed counts as 40 mm.
    /// </summary>
    public int SleeveMm => Sleeve("barbell", Bar);
    static int Sleeve(string bar, double kg) => bar switch { "ez-bar" or "swiss-bar" => 200, "trap-bar" => 250, _ => kg >= 20 ? 380 : 290 };
    public static readonly IReadOnlyDictionary<double, int> PlateMm = new Dictionary<double, int>
        { [0.5] = 12, [1] = 14, [1.25] = 16, [2] = 18, [2.5] = 20, [5] = 25, [10] = 32, [15] = 38, [20] = 45, [25] = 52 };
    static int Width(double size) => PlateMm.TryGetValue(size, out var mm) ? mm : 40;

    /// <summary>
    /// Every load the bar can take with the plate pairs owned, the empty bar included. One side holds at most what fits on
    /// its sleeve, so 20 small plates never count as one heavy load.
    /// </summary>
    public IReadOnlyList<double> BarbellLoads => LoadsOn(Bar, SleeveMm);

    /// <summary>The loads one bar can take: its weight plus every stack of plate pairs that fits its sleeves.</summary>
    public IReadOnlyList<double> LoadsOn(double barKg, int sleeveMm)
    {
        // The narrowest stack for each weight on one side.
        var side = new Dictionary<double, int> { [0] = 0 };
        foreach (var (size, count) in Plates.Where(plate => plate.Key > 0 && plate.Value >= 2).OrderByDescending(plate => plate.Key))
            foreach (var (kg, mm) in side.ToList())
                for (var plates = 1; plates <= count / 2; plates++)
                {
                    var load = Math.Round(kg + plates * size, 2);
                    var width = mm + plates * Width(size);
                    if (width > sleeveMm || side.Count >= MaxLoads) break;
                    if (!side.TryGetValue(load, out var known) || width < known) side[load] = width;
                }
        return side.Keys.Order().Select(kg => Math.Round(barKg + 2 * kg, 2)).ToList();
    }

    /// <summary>The loads on every owned bar of one kind together (a 10 kg and a 20 kg barbell give both sets), or null when none is counted.</summary>
    public IReadOnlyList<double>? LoadsFor(string kind)
    {
        var owned = Bars?.Where(bar => bar.Id == kind).ToList();
        return owned is { Count: > 0 } ? owned.SelectMany(bar => LoadsOn(bar.Kg, Sleeve(kind, bar.Kg))).Distinct().Order().ToList() : null;
    }

    public double Heaviest => BarbellLoads[^1];

    /// <summary>Dumbbell weights the lifter owns at least two of.</summary>
    public IReadOnlyList<double> Pairs => Dumbbells.Where(item => item.Value >= 2).Select(item => item.Key).OrderBy(kg => kg).ToList();

    /// <summary>Dumbbell weights the lifter owns at least one of.</summary>
    public IReadOnlyList<double> Singles => Dumbbells.Where(item => item.Value >= 1).Select(item => item.Key).OrderBy(kg => kg).ToList();

    /// <summary>Whether the dumbbells allow the exercise: a pair exercise needs two of one weight, any other dumbbell exercise one.</summary>
    public bool Allows(Exercise exercise) => !exercise.Required.Contains("dumbbell") || (exercise.Pair ? Pairs.Count > 0 : Singles.Count > 0);

    /// <summary>The exact weights for an exercise, or null when the inventory does not decide them.</summary>
    public WeightLadder? LadderFor(Exercise exercise)
    {
        var bar = exercise.Required.FirstOrDefault(id => id is "barbell" or "ez-bar" or "trap-bar");
        IReadOnlyList<double> weights = exercise.Required.Contains("dumbbell") ? (exercise.Pair ? Pairs : Singles)
            : bar is null || Plates.Count == 0 ? [] : LoadsFor(bar) ?? (bar == "barbell" ? BarbellLoads : []);
        return weights.Count == 0 ? null : Exact(weights);
    }

    /// <summary>A ladder holding exactly these weights, one single-weight step each (not limited to the eight steps a saved ladder allows).</summary>
    public static WeightLadder Exact(IEnumerable<double> weights) => new(weights.Select(kg => new LadderStep(kg, 0, kg)).ToList());

    /// <summary>
    /// The weights compressed into evenly spaced runs, for the saved ladder that older app versions read. With more than eight runs
    /// it falls back to one run from the lightest to the heaviest at the smallest gap.
    /// </summary>
    public static WeightLadder Runs(IReadOnlyList<double> weights)
    {
        var steps = new List<LadderStep>();
        var start = 0;
        while (start < weights.Count)
        {
            var end = start;
            var gap = start + 1 < weights.Count ? Math.Round(weights[start + 1] - weights[start], 2) : 0;
            while (end + 1 < weights.Count && Math.Abs(weights[end + 1] - weights[end] - gap) < 0.001) end++;
            steps.Add(new(weights[start], end > start ? gap : 0, weights[end]));
            start = end + 1;
        }
        if (steps.Count <= 8) return new(steps);
        var smallest = weights.Zip(weights.Skip(1), (low, high) => Math.Round(high - low, 2)).Min();
        return new([new(weights[0], smallest, weights[^1])]);
    }
}
