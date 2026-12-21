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
    /// <param name="seconds">How a time reads in the app's language, such as "{0} s".</param>
    /// <param name="today">Today's logged lifts, to show each finished exercise's best working set.</param>
    public static IReadOnlyList<WorkoutOverviewRow> Rows(IReadOnlyList<PlanItem> items, PlanItem? current, IReadOnlySet<string> done, IEnumerable<LiftLog> today,
        CultureInfo? culture = null, string seconds = "{0} s")
    {
        var logs = today.ToList();
        return items.Select(item =>
        {
            var state = item == current ? Current : done.Contains(item.Exercise) ? Done : Next;
            var best = state == Done ? Best(item.Exercise, logs) : null;
            culture ??= CultureInfo.InvariantCulture;
            var figures = best is { } top ? Set(top.Set, culture, top.InSeconds ? seconds : null)
                : string.Create(CultureInfo.InvariantCulture, $"{item.Sets} × {(ExerciseCatalog.Find(item.Exercise)?.Hold == true ? string.Format(CultureInfo.InvariantCulture, seconds, item.Reps) : item.Reps.ToString(CultureInfo.InvariantCulture))}");
            return new WorkoutOverviewRow(item.Exercise, state, figures);
        }).ToList();
    }

    // The heaviest-feeling working set of the exercise today, by estimated max.
    static (LoggedSet Set, bool InSeconds)? Best(string id, IReadOnlyList<LiftLog> logs)
    {
        var name = ExerciseCatalog.Find(id)?.Name ?? id;
        return logs.Where(log => log.Exercise.Equals(name, StringComparison.OrdinalIgnoreCase) || log.Exercise.Equals(id, StringComparison.OrdinalIgnoreCase))
            .SelectMany(log => log.Sets.Select(set => (Set: set, log.InSeconds))).Where(item => !item.Set.Warmup && (item.Set.Reps > 0 || item.Set.Seconds > 0))
            .OrderByDescending(item => item.Set.Reps == 0 ? 0 : item.InSeconds ? item.Set.Kg : LiftEngine.EstimatedMax(item.Set.ToLiftSet()))
            .ThenByDescending(item => item.InSeconds ? item.Set.Reps : item.Set.Seconds ?? 0).Select(item => ((LoggedSet, bool)?)item).FirstOrDefault();
    }

    static string Set(LoggedSet set, CultureInfo culture, string? seconds) =>
        seconds is not null ? (set.Kg > 0 ? string.Create(culture, $"{set.Kg:0.##} kg × ") : "") + string.Format(culture, seconds, set.Reps) :
        set.Reps == 0 && set.Seconds is > 0 ? string.Create(culture, $"{set.Seconds} s")
        : set.Kg > 0 ? string.Create(culture, $"{set.Kg:0.##} kg × {set.Reps}")
        : string.Create(culture, $"× {set.Reps}");
}
