namespace FamilyHub.Client.Core;

/// <summary>One time a record was set: the weight, the reps done with it (seconds when InSeconds), when, and the record it beat (null for the first lift).</summary>
public sealed record LiftRecord(DateTimeOffset At, double Kg, int Reps, double? BeatKg, bool Timed, bool InSeconds = false)
{
    public double? GainKg => BeatKg is { } beat ? Kg - beat : null;
}

/// <summary>
/// Records follow one rule: a working set with at least one rep at a weight heavier than any before it. The first lift of an
/// exercise starts its timeline. The best lift is the heaviest weight with the most reps done at it.
/// </summary>
public static class LiftRecords
{
    static IEnumerable<(DateTimeOffset At, LoggedSet Set, bool InSeconds)> Lifted(IEnumerable<LiftLog> logs, string exercise) =>
        logs.Where(log => WorkoutRecents.Matches(log, exercise))
            .SelectMany(log => log.Working.Where(set => set.Reps > 0).Select(set => (At: set.At ?? log.When, Set: set, log.InSeconds)))
            .OrderBy(item => item.At);

    /// <summary>Every record for an exercise, oldest first.</summary>
    public static IReadOnlyList<LiftRecord> Timeline(IEnumerable<LiftLog> logs, string exercise)
    {
        var records = new List<LiftRecord>();
        double? heaviest = null;
        foreach (var (at, set, seconds) in Lifted(logs, exercise))
        {
            if (heaviest is { } best && set.Kg <= best) continue;
            records.Add(new(at, set.Kg, set.Reps, heaviest, set.At is not null, seconds));
            heaviest = set.Kg;
        }
        return records;
    }

    /// <summary>The heaviest weight lifted and the most reps done at it, with the time of that set; null before the first lift.</summary>
    public static LiftRecord? Best(IEnumerable<LiftLog> logs, string exercise)
    {
        var sets = Lifted(logs, exercise).ToList();
        if (sets.Count == 0) return null;
        var top = sets.Max(item => item.Set.Kg);
        var best = sets.Where(item => item.Set.Kg == top).MaxBy(item => (item.InSeconds, item.Set.Reps, -item.At.ToUnixTimeSeconds()));
        return new(best.At, best.Set.Kg, best.Set.Reps, null, best.Set.At is not null, best.InSeconds);
    }

    /// <summary>Every exercise in the catalogue plus any other name in the log, in alphabetical order, with its best lift.</summary>
    public static IReadOnlyList<(string Name, Exercise? Exercise, LiftRecord? Best)> All(IReadOnlyList<LiftLog> logs, StringComparer order)
    {
        var names = ExerciseCatalog.All.Select(exercise => exercise.Name)
            .Concat(logs.Select(log => log.Exercise.Trim())).Distinct(StringComparer.OrdinalIgnoreCase);
        return names.Select(name => (name, ExerciseCatalog.All.FirstOrDefault(item => item.Name.Equals(name, StringComparison.OrdinalIgnoreCase)), Best(logs, name)))
            .OrderBy(row => row.name, order).ToList();
    }
}
