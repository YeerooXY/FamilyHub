namespace FamilyHub.Client.Core;

/// <summary>The muscle groups the setup asks about, in the order they are shown.</summary>
public static class MuscleGroups
{
    public static readonly IReadOnlyList<string> All = ["chest", "back", "shoulders", "arms", "legs", "core"];
}

/// <summary>One exercise: a stable id (saved on the server), its group, its icon name and whether it trains several joints at once.</summary>
public sealed record Exercise(string Id, string Name, string Group, bool Compound = false, bool Bodyweight = false)
{
    public string Icon => "lift-" + Id;
}

public static class ExerciseCatalog
{
    public static readonly IReadOnlyList<Exercise> All =
    [
        new("bench-press", "Bench press", "chest", true), new("incline-press", "Incline press", "chest", true),
        new("push-up", "Push-up", "chest", true, true), new("chest-fly", "Chest fly", "chest"),
        new("deadlift", "Deadlift", "back", true), new("barbell-row", "Barbell row", "back", true),
        new("pull-up", "Pull-up", "back", true, true), new("lat-pulldown", "Lat pulldown", "back", true),
        new("overhead-press", "Overhead press", "shoulders", true), new("lateral-raise", "Lateral raise", "shoulders"),
        new("face-pull", "Face pull", "shoulders"),
        new("bicep-curl", "Biceps curl", "arms"), new("hammer-curl", "Hammer curl", "arms"),
        new("tricep-extension", "Triceps extension", "arms"), new("dip", "Dip", "arms", true, true),
        new("squat", "Squat", "legs", true), new("leg-press", "Leg press", "legs", true), new("lunge", "Lunge", "legs", true),
        new("romanian-deadlift", "Romanian deadlift", "legs", true), new("hip-thrust", "Hip thrust", "legs", true),
        new("calf-raise", "Calf raise", "legs"),
        new("plank", "Plank", "core", false, true), new("crunch", "Crunch", "core", false, true),
        new("leg-raise", "Hanging leg raise", "core", false, true)
    ];

    public static Exercise? Find(string id) => All.FirstOrDefault(exercise => exercise.Id == id);

    public static IEnumerable<Exercise> In(string group) => All.Where(exercise => exercise.Group == group);
}
