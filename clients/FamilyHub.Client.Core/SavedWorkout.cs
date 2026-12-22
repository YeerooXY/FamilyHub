using System.Text.Json;

namespace FamilyHub.Client.Core;

/// <summary>One exercise of a saved workout. Reps are the ones asked for (seconds for timed work); the weight is never saved, since it depends on who trains.</summary>
public sealed record SavedExercise(string Exercise, int Sets, int Reps);

/// <summary>
/// A workout someone put together, or got at a gym, and kept ("workout" entry). Shared ones can be opened by the whole family; each
/// person gets their own weights, and a swap for what they do not have or should not do. Author is null for the lifter's own.
/// </summary>
public sealed record SavedWorkout(string Id, string Name, IReadOnlyList<SavedExercise> Items, bool Shared = false, string? Author = null)
{
    public const string Kind = "workout";
    public const int MostExercises = 10, NameLength = 40;

    public static IReadOnlyList<SavedWorkout> Read(IEnumerable<FitnessEntry> entries)
    {
        var found = new List<SavedWorkout>();
        foreach (var entry in entries.Where(entry => entry.Kind == Kind).OrderByDescending(entry => entry.At))
        {
            try
            {
                found.Add(new(entry.Id, entry.Data.GetProperty("name").GetString()!, entry.Data.GetProperty("items").EnumerateArray()
                        .Select(item => new SavedExercise(item.GetProperty("exercise").GetString()!, item.GetProperty("sets").GetInt32(), item.GetProperty("reps").GetInt32())).ToList(),
                    entry.Data.TryGetProperty("shared", out var shared) && shared.GetBoolean(), entry.Author));
            }
            catch (Exception ex) when (ex is KeyNotFoundException or InvalidOperationException or FormatException) { }
        }
        return found;
    }

    public PendingFitness Entry(DateTimeOffset when)
    {
        var data = new Dictionary<string, object>
        {
            ["name"] = Name.Trim(), ["items"] = Items.Select(item => new Dictionary<string, object> { ["exercise"] = item.Exercise, ["sets"] = item.Sets, ["reps"] = item.Reps }).ToList()
        };
        if (Shared) data["shared"] = true;
        return new(Id, Kind, when.ToUnixTimeSeconds(), JsonSerializer.Serialize(data));
    }

    /// <summary>A planned day kept as a workout, with the exercises it was made of before any swap.</summary>
    public static SavedWorkout From(PlanDay day, string name, bool shared = false) => new(PendingFitness.NewId(), name, day.Items.Take(MostExercises)
        .Select(item => new SavedExercise(item.InsteadOf ?? item.Exercise, item.Sets, item.Reps == 0 ? 8 : item.Reps)).ToList(), shared);

    /// <summary>The workout for this lifter today: the sets and reps as saved, their own weights, and swaps where needed.</summary>
    public PlanDay For(int day, FitnessSetupChoices choices, IReadOnlyDictionary<string, double> maxes, PlanContext? context)
    {
        // Mostly sets of six or fewer is a strength day, which also sets the rests.
        var lifts = Items.Where(item => ExerciseCatalog.Find(item.Exercise) is { Weighted: true, Hold: false }).ToList();
        var type = lifts.Count > 0 && lifts.Count(item => item.Reps <= 6) * 2 > lifts.Count ? DayType.Strength : DayType.Hypertrophy;
        var asked = Items.DistinctBy(item => item.Exercise).ToDictionary(item => item.Exercise);
        var fitted = FamilyWorkoutDay.Fitted(asked.Keys, choices, context, exercise => PlanEngine.Item(exercise, type, maxes, context), exercise => PlanEngine.Fits(exercise, type, maxes, context));
        return new(day, type, fitted.Select(item => Asked(item, asked[item.InsteadOf ?? item.Exercise], maxes, context)).ToList());
    }

    static PlanItem Asked(PlanItem item, SavedExercise saved, IReadOnlyDictionary<string, double> maxes, PlanContext? context)
    {
        var exercise = ExerciseCatalog.Find(item.Exercise)!;
        // Seconds and reps do not translate, and a swapped bodyweight exercise keeps the reps that suit the lifter.
        if (ExerciseCatalog.Find(saved.Exercise)?.Hold != exercise.Hold) return item with { Sets = saved.Sets };
        // The reps asked for stay when the lifter is past this variant; at their limit, or in a swap, the plan's own count is the most.
        var able = item.InsteadOf is null && (exercise.Chain is not { } chain || context is null || context.Level(chain) > exercise.Rank);
        if (exercise.Hold) able = item.InsteadOf is null && (exercise.Loaded || item.Reps >= TimedSets.Seconds(exercise));
        if (!exercise.Weighted || exercise.Hold) return item with { Sets = saved.Sets, Reps = able ? saved.Reps : Math.Min(saved.Reps, item.Reps) };
        if (!maxes.TryGetValue(exercise.Id, out var max)) return item with { Sets = saved.Sets, Reps = saved.Reps };
        if (context is null) return item with { Sets = saved.Sets, Reps = saved.Reps, Kg = new LiftEngine().WeightFor(max, saved.Reps, 2) };
        var (kg, reps) = context.LadderFor(exercise).Pick(max, saved.Reps, 2);
        return item with { Sets = saved.Sets, Reps = reps, Kg = kg };
    }
}
