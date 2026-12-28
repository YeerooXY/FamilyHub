namespace FamilyHub.Client.Core;

/// <summary>The muscle groups the setup asks about, in the order they are shown.</summary>
public static class MuscleGroups
{
    public static readonly IReadOnlyList<string> All = ["chest", "back", "shoulders", "arms", "legs", "core"];
}

/// <summary>
/// One exercise: a stable id (saved on the server), its group and category, and whether it trains several joints at once.
/// Needs lists the equipment that must be owned (empty means the floor and the body are enough). Bodyweight exercises are
/// progressed by reps and variants instead of kilograms: those that belong to a Chain are ordered by Rank, easiest first.
/// A Hold is timed in seconds instead of counted in reps. A Pair exercise needs two dumbbells of one weight. A bench stands in for a box, except for box jumps. Variants share the drawing of their main movement (Archetype).
/// </summary>
public sealed record Exercise(string Id, string Name, string Group, bool Compound = false, bool Bodyweight = false,
    string[]? Needs = null, string? Chain = null, int Rank = 0, bool Hold = false, string Category = "", string? Archetype = null, bool Pair = false, bool Loaded = false)
{
    /// <summary>Whether its sets have a weight. Timed work has none, except carries.</summary>
    public bool Weighted => !Bodyweight && (!Hold || Loaded);
    /// <summary>Done against a band: a weight on it is the band's pull, not a load added to the body.</summary>
    public bool Band => Bodyweight && Required.Contains("bands");
    /// <summary>A big lift a max check can test: timed work has no one-rep max.</summary>
    public bool HasMax => Compound && !Hold;
    /// <summary>A lift the plan tests with one heavy rep: presses, squats and deadlifts with a weight. Rows, lunges and good mornings lose their form first.</summary>
    public bool Tested => HasMax && Weighted && (Category is "press" or "quads" && Id is not ("lunge" or "reverse-lunge") || Id is "deadlift" or "trap-bar-deadlift");
    /// <summary>Timed exercises whose sets were logged in reps before 22 December 2026; a log from then says so itself (LiftLog.InSeconds).</summary>
    public bool OnceCounted => Id is "farmer-carry" or "suitcase-carry" or "jump-rope";
    public string Icon => "lift-" + (Archetype ?? Id);
    public IReadOnlyList<string> Required => Needs ?? [];
    /// <summary>Work meant to keep the heart rate up (burpees, swings, jumps, carries): it rests the least.</summary>
    public bool Conditioning => Category is "conditioning" or "carry"
        || Id is "kettlebell-swing" or "box-jump" or "jump-squat" or "mountain-climber" or "medball-slam" or "farmer-carry";
    public bool Possible(IReadOnlyCollection<string>? owned) => owned is null || Required.All(need => owned.Contains(need) || need == "box" && Id != "box-jump" && owned.Contains("bench"));
}

public static class ExerciseCatalog
{
    public static readonly IReadOnlyList<Exercise> All = Parse(ExerciseData.Table);

    static List<Exercise> Parse(string table) => table.Split('\n', StringSplitOptions.RemoveEmptyEntries | StringSplitOptions.TrimEntries).Select(line =>
    {
        var part = line.Split('|');
        var chain = part[6].Length > 0 ? part[6].Split(':') : null;
        return new Exercise(part[2], part[3], part[0], part[5].Contains('C'), part[5].Contains('B'), part[4].Length > 0 ? part[4].Split(',') : null,
            chain?[0], chain is null ? 0 : int.Parse(chain[1], System.Globalization.CultureInfo.InvariantCulture), part[5].Contains('H'), part[1], part[7].Length > 0 ? part[7] : null, part[5].Contains('P'), part[5].Contains('L'));
    }).ToList();

    static readonly Dictionary<string, Exercise> ByName = All.ToDictionary(exercise => exercise.Name, StringComparer.OrdinalIgnoreCase);

    /// <summary>The exercise with this catalogue name, as logs store it.</summary>
    public static Exercise? Named(string name) => ByName.GetValueOrDefault(name.Trim());

    public static Exercise? Find(string id) => All.FirstOrDefault(exercise => exercise.Id == id);

    public static IEnumerable<Exercise> In(string group) => All.Where(exercise => exercise.Group == group);

    /// <summary>The exercises of a group that the owned equipment allows. Null means no restriction.</summary>
    public static IEnumerable<Exercise> Available(string group, IReadOnlyCollection<string>? owned) => In(group).Where(exercise => exercise.Possible(owned));

    /// <summary>The equipment that would unlock more exercises than the lifter has now, used to suggest what to add.</summary>
    public static IReadOnlyList<(Equipment Item, int Unlocks)> Unlockable(IReadOnlyCollection<string> owned) => EquipmentCatalog.All.Where(item => !owned.Contains(item.Id))
        .Select(item => (item, All.Count(exercise => !exercise.Possible(owned) && exercise.Possible([.. owned, item.Id])))).Where(pair => pair.Item2 > 0).OrderByDescending(pair => pair.Item2).ToList();

    /// <summary>For a chain the exercise matching the lifter's level: the highest rank at or below it that the equipment allows, else the easiest allowed.</summary>
    public static Exercise? AtLevel(string chain, int level, IReadOnlyCollection<string>? owned)
    {
        var options = All.Where(exercise => exercise.Chain == chain && exercise.Possible(owned)).OrderBy(exercise => exercise.Rank).ToList();
        return options.LastOrDefault(exercise => exercise.Rank <= level) ?? options.FirstOrDefault();
    }
}
