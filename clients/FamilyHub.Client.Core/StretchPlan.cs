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

    /// <summary>The holds in order: a stretch with sides becomes a left hold and then a right hold.</summary>
    public static IReadOnlyList<StretchStep> Steps(IReadOnlyList<Stretch> stretches) =>
        stretches.SelectMany((stretch, index) => stretch.Sides
            ? new[] { new StretchStep(stretch, "left", index + 1), new StretchStep(stretch, "right", index + 1) }
            : [new StretchStep(stretch, null, index + 1)]).ToList();
}
