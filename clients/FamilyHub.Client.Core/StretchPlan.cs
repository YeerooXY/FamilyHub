namespace FamilyHub.Client.Core;

/// <summary>One cool-down stretch: its id (the drawing is line-stretch-{id}.webp), name and whether each side is held in turn.</summary>
public sealed record Stretch(string Id, string Name, bool Sides);

/// <summary>One hold in the cool-down: the stretch, the side (null when both sides stretch together) and its place in the list.</summary>
public sealed record StretchStep(Stretch Stretch, string? Side, int Number);

/// <summary>The end-of-workout cool-down: six stretches chosen for the day's focus, each held for 30 seconds a side.</summary>
public static class StretchPlan
{
    public const int HoldSeconds = 30;

    public static readonly IReadOnlyList<Stretch> All =
    [
        new("quad", "Quad stretch", true),
        new("hamstring", "Hamstring stretch", true),
        new("hip-flexor", "Hip flexor stretch", true),
        new("glute", "Glute stretch", true),
        new("calf", "Calf stretch", true),
        new("chest", "Chest opener", false),
        new("shoulder", "Shoulder stretch", true),
        new("triceps", "Triceps stretch", true),
        new("child", "Child's pose", false),
    ];

    /// <summary>Six stretches for a day focus from PlanEngine.Focus ("legs", "push", "pull", "upper", "arms", "core", "full")
    /// or "cardio" for a run on its own.</summary>
    public static IReadOnlyList<Stretch> For(string focus) => (focus switch
    {
        "legs" or "cardio" => new[] { "quad", "hamstring", "hip-flexor", "glute", "calf", "child" },
        "push" or "upper" or "arms" => ["chest", "shoulder", "triceps", "hip-flexor", "hamstring", "child"],
        "pull" => ["shoulder", "chest", "triceps", "hamstring", "hip-flexor", "child"],
        _ => ["quad", "hamstring", "hip-flexor", "chest", "shoulder", "child"],
    }).Select(id => All.First(stretch => stretch.Id == id)).ToList();

    /// <summary>
    /// Six stretches for the exercises just done (owner, 21 Dec 2026: the stretches should fit the day's exercises): each exercise
    /// votes for the stretches of the muscles it worked, the most worked come first, and the day's focus fills any gap. Child's pose
    /// stays last as the closing hold. Names or ids the catalogue does not know are skipped.
    /// </summary>
    public static IReadOnlyList<Stretch> For(string focus, IEnumerable<string> exercises)
    {
        var votes = new Dictionary<string, int>();
        foreach (var name in exercises)
        {
            if (ExerciseCatalog.All.FirstOrDefault(exercise => exercise.Id == name || exercise.Name.Equals(name, StringComparison.OrdinalIgnoreCase)) is not { } exercise) continue;
            foreach (var (id, weight) in Worked(exercise)) votes[id] = votes.GetValueOrDefault(id) + weight;
        }
        var fallback = For(focus).Select(stretch => stretch.Id).ToList();
        var chosen = votes.Where(vote => vote.Key != "child").OrderByDescending(vote => vote.Value).ThenBy(vote => fallback.IndexOf(vote.Key) is var at && at < 0 ? 99 : at)
            .Select(vote => vote.Key).Take(5).ToList();
        foreach (var id in fallback.Where(id => id != "child" && !chosen.Contains(id)))
            if (chosen.Count < 5) chosen.Add(id);
        chosen.Add("child");
        return chosen.Select(id => All.First(stretch => stretch.Id == id)).ToList();
    }

    // The stretches for the muscles an exercise works, with how strongly it works them.
    static IEnumerable<(string Id, int Weight)> Worked(Exercise exercise) => exercise.Category switch
    {
        "quads" => [("quad", 3), ("hip-flexor", 2), ("glute", 1)],
        "hamstrings" or "hinge" => [("hamstring", 3), ("glute", 2), ("child", 1)],
        "glutes" => [("glute", 3), ("hip-flexor", 2), ("hamstring", 1)],
        "calves" => [("calf", 3)],
        "press" when exercise.Group == "chest" => [("chest", 3), ("triceps", 2), ("shoulder", 1)],
        "fly" or "bodyweight" when exercise.Group == "chest" => [("chest", 3), ("shoulder", 1), ("triceps", 1)],
        "press" or "raise" or "rear" => [("shoulder", 3), ("triceps", 1), ("chest", 1)],
        "row" or "vertical" or "traps" => [("shoulder", 2), ("child", 2), ("chest", 1)],
        "triceps" => [("triceps", 3), ("shoulder", 1)],
        "biceps" or "forearms" => [("chest", 2), ("shoulder", 1)],
        "abs" or "rotation" or "stability" => [("hip-flexor", 2), ("child", 2)],
        "carry" => [("shoulder", 2), ("hamstring", 1), ("calf", 1)],
        "conditioning" => [("calf", 2), ("quad", 2), ("hip-flexor", 1)],
        _ => []
    };

    /// <summary>The holds in order: a stretch with sides becomes a left hold and then a right hold.</summary>
    public static IReadOnlyList<StretchStep> Steps(IReadOnlyList<Stretch> stretches) =>
        stretches.SelectMany((stretch, index) => stretch.Sides
            ? new[] { new StretchStep(stretch, "left", index + 1), new StretchStep(stretch, "right", index + 1) }
            : [new StretchStep(stretch, null, index + 1)]).ToList();
}
