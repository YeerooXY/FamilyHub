using System.Text.Json;

namespace FamilyHub.Client.Core;

public static class WorkoutRecents
{
    public static LiftLog? Read(FitnessEntry entry)
    {
        if (entry.Kind != "lift") return null;
        try
        {
            var log = entry.ToLiftLog();
            if (string.IsNullOrWhiteSpace(log.Exercise) || log.Exercise.Length > 60 || log.Sets.Count is < 1 or > 30
                || log.Sets.Any(set => !WorkoutSession.ValidWeight(set.Kg) || set.Reps < 0 || set.Reps > (log.Timed ? WorkoutSession.MaxSeconds : WorkoutSession.MaxReps) || set.Rir is < WorkoutMoments.Failure or > 10))
                return null;
            return log;
        }
        catch (Exception ex) when (ex is JsonException or KeyNotFoundException or InvalidOperationException or FormatException or ArgumentOutOfRangeException)
        {
            return null;
        }
    }

    /// <summary>The estimated best lift per exercise id from the logged workouts, for planning a week.</summary>
    public static Dictionary<string, double> Maxes(IEnumerable<FitnessEntry> entries, DateTimeOffset? now = null) =>
        Maxes(entries.Where(entry => entry.Kind == "lift").Select(Read).OfType<LiftLog>(), now ?? DateTimeOffset.UtcNow);

    public static Dictionary<string, double> Maxes(IEnumerable<LiftLog> logs, DateTimeOffset now)
    {
        var all = logs.ToList();
        var max = new Dictionary<string, double>();
        foreach (var exercise in ExerciseCatalog.All.Where(exercise => !exercise.Hold))
            if (LiftProgression.Estimate(all.Where(log => Matches(log, exercise.Name)), now) is { } estimate) max[exercise.Id] = estimate;
        return max;
    }

    /// <summary>The heaviest weight lifted for at least one rep in a working set, per exercise id. A personal record beats it.</summary>
    public static Dictionary<string, double> Heaviest(IEnumerable<FitnessEntry> entries)
    {
        var logs = entries.Where(entry => entry.Kind == "lift").Select(Read).Where(log => log is not null).Select(log => log!).ToList();
        var heaviest = new Dictionary<string, double>();
        foreach (var exercise in ExerciseCatalog.All)
        {
            var lifted = logs.Where(log => Matches(log, exercise.Name)).SelectMany(log => log.Working).Where(set => set.Reps > 0).Select(set => set.Kg).ToList();
            if (lifted.Count > 0) heaviest[exercise.Id] = lifted.Max();
        }
        return heaviest;
    }

    /// <summary>The day's planned exercises that have a lift logged on <paramref name="date"/>, by id.</summary>
    public static HashSet<string> DoneOn(IEnumerable<FitnessEntry> entries, PlanDay day, DateOnly date)
    {
        var logs = entries.Where(entry => entry.Kind == "lift" && DateOnly.FromDateTime(entry.When.LocalDateTime) == date).Select(Read).OfType<LiftLog>().ToList();
        return day.Items.Where(item => ExerciseCatalog.Find(item.Exercise) is { } exercise && logs.Any(log => Matches(log, exercise.Name))).Select(item => item.Exercise).ToHashSet();
    }

    public static bool Matches(LiftLog log, string exercise) =>
        string.Equals(log.Exercise.Trim(), exercise.Trim(), StringComparison.OrdinalIgnoreCase);

    public static double? Estimate(IEnumerable<LiftLog> newestFirst)
    {
        foreach (var log in newestFirst)
        {
            double? estimate = null;
            foreach (var set in log.Working)
                estimate = LiftEngine.Blend(set.ToLiftSet(), estimate);
            if (estimate is not null) return estimate;
        }
        return null;
    }
}
