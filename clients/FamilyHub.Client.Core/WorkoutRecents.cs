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
                || log.Sets.Any(set => !WorkoutSession.ValidWeight(set.Kg) || set.Reps is < 0 or > 100 || set.Rir is < 0 or > 10))
                return null;
            return log;
        }
        catch (Exception ex) when (ex is JsonException or KeyNotFoundException or InvalidOperationException or FormatException or ArgumentOutOfRangeException)
        {
            return null;
        }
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
