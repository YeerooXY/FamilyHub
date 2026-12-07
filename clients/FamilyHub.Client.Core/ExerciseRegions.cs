namespace FamilyHub.Client.Core;

/// <summary>
/// The part of a muscle group an exercise works most: upper, middle or lower chest; front, side or rear shoulders; the lats
/// (vertical pulls), the middle back (rows), the lower back (hinges) or the traps. Other groups use their category (quads,
/// hamstrings, glutes, calves, biceps, triceps and so on). A day that takes two exercises from one group takes them from two
/// regions where it can, and a swap offers the same region first.
/// </summary>
public static class ExerciseRegions
{
    public static string Of(Exercise exercise) => exercise.Group switch
    {
        "chest" => Chest(exercise.Id),
        "shoulders" => exercise.Category switch
        {
            "press" => "front-delts",
            "rear" => exercise.Id == "upright-row" ? "side-delts" : "rear-delts",
            _ => exercise.Id.Contains("front-raise") ? "front-delts" : exercise.Id == "incline-y-raise" ? "rear-delts" : "side-delts"
        },
        "back" => exercise.Category switch { "vertical" => "lats", "row" => "mid-back", "hinge" => "lower-back", _ => "traps" },
        _ => exercise.Category
    };

    // Incline work and low-to-high flies aim at the upper chest, a decline push-up too (the body slopes down to the hands);
    // decline presses, dips and high-to-low flies at the lower chest; flat work at the middle.
    static string Chest(string id) =>
        id is "decline-push-up" or "low-cable-fly" || id.Contains("incline") && id != "incline-push-up" ? "upper-chest"
        : id.Contains("decline") || id is "dip" or "high-cable-fly" ? "lower-chest"
        : "middle-chest";

    /// <summary>The label for a region key.</summary>
    public static string Name(string region) => region switch
    {
        "upper-chest" => "Upper chest", "middle-chest" => "Middle chest", "lower-chest" => "Lower chest",
        "front-delts" => "Front shoulders", "side-delts" => "Side shoulders", "rear-delts" => "Rear shoulders",
        "lats" => "Lats", "mid-back" => "Middle back", "lower-back" => "Lower back", "traps" => "Traps",
        "quads" => "Quads", "hamstrings" => "Hamstrings", "glutes" => "Glutes", "calves" => "Calves",
        "biceps" => "Biceps", "triceps" => "Triceps", "forearms" => "Forearms",
        "abs" => "Abs", "rotation" => "Obliques", "stability" => "Core stability", "carry" => "Carries", "conditioning" => "Conditioning",
        _ => "Other"
    };
}
