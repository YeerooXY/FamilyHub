using System.Globalization;

namespace FamilyHub.Client.Core;

/// <summary>One exercise in the workout overview: its catalogue id, whether it is done, being done now or still to come, and
/// its figures (the best working set when done, the planned sets and reps otherwise).</summary>
public sealed record WorkoutOverviewRow(string Exercise, string State, string Figures);

/// <summary>The rows of the workout overview sheet (owner, 21 Dec 2026: an overview of what exercises are left).</summary>
public static class WorkoutOverview
{
    public const string Done = "done", Current = "current", Next = "next";

    /// <param name="items">The day's plan in order.</param>
    /// <param name="current">The exercise on the stage.</param>
    /// <param name="done">Exercises finished in this workout, by id.</param>
    /// <param name="today">Today's logged lifts, to show each finished exercise's best working set.</param>
    public static IReadOnlyList<WorkoutOverviewRow> Rows(IReadOnlyList<PlanItem> items, PlanItem? current, IReadOnlySet<string> done, IEnumerable<LiftLog> today,
        CultureInfo? culture = null)
    {
        var logs = today.ToList();
        return items.Select(item =>
        {
            var state = item == current ? Current : done.Contains(item.Exercise) ? Done : Next;
            var best = state == Done ? Best(item.Exercise, logs) : null;
            culture ??= CultureInfo.InvariantCulture;
            var figures = best is { } set ? Set(set, culture)
                : string.Create(CultureInfo.InvariantCulture, $"{item.Sets} × {item.Reps}");
            return new WorkoutOverviewRow(item.Exercise, state, figures);
        }).ToList();
    }

    // The heaviest-feeling working set of the exercise today, by estimated max.
    static LoggedSet? Best(string id, IReadOnlyList<LiftLog> logs)
    {
        var name = ExerciseCatalog.Find(id)?.Name ?? id;
        return logs.Where(log => log.Exercise.Equals(name, StringComparison.OrdinalIgnoreCase) || log.Exercise.Equals(id, StringComparison.OrdinalIgnoreCase))
            .SelectMany(log => log.Sets).Where(set => !set.Warmup && (set.Reps > 0 || set.Seconds > 0))
            .OrderByDescending(set => set.Reps > 0 ? LiftEngine.EstimatedMax(set.ToLiftSet()) : 0).ThenByDescending(set => set.Seconds ?? 0).FirstOrDefault();
    }

    static string Set(LoggedSet set, CultureInfo culture) =>
        set.Reps == 0 && set.Seconds is > 0 ? string.Create(culture, $"{set.Seconds} s")
        : set.Kg > 0 ? string.Create(culture, $"{set.Kg:0.##} kg × {set.Reps}")
        : string.Create(culture, $"× {set.Reps}");
}
