namespace FamilyHub.Client.Core;

/// <summary>One kind of equipment. Weighted equipment has a ladder of weights the lifter can load.</summary>
public sealed record Equipment(string Id, string Name, bool Weighted, string Icon);

public static class EquipmentCatalog
{
    public static readonly IReadOnlyList<Equipment> All =
    [
        new("barbell", "Barbell", true, "equip-barbell"), new("rack", "Rack", false, "equip-rack"), new("bench", "Bench", false, "equip-bench"),
        new("dumbbell", "Dumbbells", true, "equip-dumbbell"), new("kettlebell", "Kettlebells", true, "equip-kettlebell"), new("ez-bar", "EZ curl bar", true, "equip-ez-bar"),
        new("trap-bar", "Trap bar", true, "equip-trap-bar"), new("plates", "Plates", true, "equip-plates"), new("smith", "Smith", true, "equip-smith"),
        new("cable", "Cables", true, "equip-cable"), new("machine", "Machines", true, "equip-machine"), new("legpress", "Leg press", true, "equip-legpress"),
        new("pullup-bar", "Pull-up bar", false, "equip-pullup-bar"), new("dip-bars", "Dip bars", false, "equip-dip-bars"), new("rings", "Rings", false, "equip-rings"),
        new("bands", "Bands", false, "equip-bands"), new("box", "Plyo box", false, "equip-box"), new("ab-wheel", "Ab wheel", false, "equip-ab-wheel"),
        new("medball", "Med ball", false, "equip-medball"), new("rope", "Jump rope", false, "equip-rope"), new("mat", "Mat", false, "equip-mat"),
        new("wallbars", "Wall bars", false, "equip-wallbars"), new("swissball", "Yoga ball", false, "equip-swissball"), new("roller", "Foam roller", false, "equip-roller"),
        new("suspension", "Suspension trainer", false, "equip-suspension"), new("battle-rope", "Battle ropes", false, "equip-battle-rope")
    ];

    /// <summary>Quick starting points for the equipment step; the lifter can still change each item.</summary>
    public static readonly IReadOnlyList<(string Id, string Name, string[] Items)> Presets =
    [
        ("gym", "Full gym", All.Where(item => item.Id is not "rings" and not "suspension" and not "battle-rope" and not "wallbars").Select(item => item.Id).ToArray()),
        ("home", "Home basics", ["dumbbell", "bench", "bands", "pullup-bar", "mat", "kettlebell", "rope"]),
        ("none", "No equipment", [])
    ];

    public static Equipment? Find(string id) => All.FirstOrDefault(item => item.Id == id);

    /// <summary>The weights a piece of equipment starts with until the lifter describes their own.</summary>
    public static WeightLadder DefaultLadder(string id) => id switch
    {
        "barbell" or "trap-bar" or "smith" => new([new(20, 2.5, 150)]),
        "ez-bar" => new([new(10, 2.5, 60)]),
        "plates" => new([new(5, 5, 25)]),
        "legpress" => new([new(20, 10, 250)]),
        "dumbbell" => new([new(2, 2, 40)]),
        "kettlebell" => new([new(4, 4, 32)]),
        "cable" => new([new(5, 5, 90)]),
        _ => new([new(5, 5, 100)])
    };
}

/// <summary>A run of weights: from, to and the step between them. A single weight has From equal to To.</summary>
public sealed record LadderStep(double From, double Step, double To);

/// <summary>
/// The weights a lifter can load on one machine or kind of weights, described as steps (5 kg up to 60, then 10 kg up to 90).
/// The plan only uses these weights, and when two neighbours are far apart it picks the one whose rep count lands closest to the target.
/// </summary>
public sealed record WeightLadder(IReadOnlyList<LadderStep> Steps)
{
    public const int MaxWeights = 200;

    public IReadOnlyList<double> Weights
    {
        get
        {
            var weights = new SortedSet<double>();
            foreach (var step in Steps)
            {
                if (!Valid(step)) continue;
                if (step.Step <= 0 || step.From >= step.To) weights.Add(Math.Round(step.From, 2));
                else for (var kg = step.From; kg <= step.To + 1e-9 && weights.Count < MaxWeights; kg += step.Step) weights.Add(Math.Round(kg, 2));
            }
            return weights.ToList();
        }
    }

    public static bool Valid(LadderStep step) => step.From is >= 0.5 and <= 500 && step.To is >= 0.5 and <= 500 && step.Step is >= 0 and <= 100 && step.From <= step.To;

    public bool Usable => Steps.Count is >= 1 and <= 8 && Steps.All(Valid) && Weights.Count > 0;

    public double Nearest(double kg) => Weights.OrderBy(weight => Math.Abs(weight - kg)).ThenBy(weight => weight).First();

    /// <summary>The fewest reps the plan asks for a target: 3 under it, and never under 4 unless the target itself is lower (sets of 2 are not a workout).</summary>
    public static int FewestReps(int targetReps) => Math.Max(targetReps - LiftProgression.RepRangeTolerance, Math.Min(targetReps, 4));

    /// <summary>The most reps a set asks for when the heaviest weight owned is light: beyond about 30 a set trains endurance.</summary>
    public const int MostReps = 30;

    /// <summary>
    /// The weight and rep count for a target. The reps one can do at a weight follow from the estimated max (Epley), with some reps left in reserve.
    /// Of the weights just under and just over the ideal one, the one whose reps land closest to the target wins.
    /// </summary>
    public (double Kg, int Reps) Pick(double estimatedMax, int targetReps, int rir)
    {
        var weights = Weights;
        var ideal = estimatedMax / (1 + (targetReps + rir) / 30.0);
        var below = weights.Where(weight => weight <= ideal + 1e-9).DefaultIfEmpty(weights[0]).Max();
        var above = weights.Where(weight => weight >= ideal - 1e-9).DefaultIfEmpty(weights[^1]).Min();
        int RepsAt(double weight) => (int)Math.Round(Math.Clamp((estimatedMax / weight - 1) * 30 - rir, 1, Math.Max(MostReps, targetReps)));
        var lower = (Kg: below, Reps: RepsAt(below));
        var upper = (Kg: above, Reps: RepsAt(above));
        // A heavier weight that leaves too few reps is too big a step (6 kg dumbbells for a 7 kg max): the
        // lighter one wins, at up to 3 reps over the target. So does a weight over the estimated max, also for a single.
        if ((upper.Reps < FewestReps(targetReps) || upper.Kg > estimatedMax + 1e-9) && lower.Kg < upper.Kg) return (lower.Kg, Math.Min(lower.Reps, LiftProgression.TopReps(targetReps)));
        return Math.Abs(lower.Reps - targetReps) <= Math.Abs(upper.Reps - targetReps) ? lower : upper;
    }
}
