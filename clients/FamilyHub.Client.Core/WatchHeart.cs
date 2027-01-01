using System.Runtime.CompilerServices;
using System.Text.Json;

namespace FamilyHub.Client.Core;

/// <summary>One heart rate another app on this device knows, and the name of that app.</summary>
public readonly record struct HealthReading(DateTimeOffset At, int Bpm, string App);

/// <summary>What came of asking the person: yes, no, or no question at all, because the phone stops asking after two refusals.</summary>
public enum HealthAnswer { Allowed, Refused, NotAsked }

/// <summary>
/// Heart rates other apps on this device keep: Health Connect on Android. The app of a Garmin, Samsung or other watch puts them
/// there once the watch has synced, minutes or hours after a workout.
/// </summary>
public interface IHealthStore
{
    /// <summary>Whether the person lets FamilyHub read them. They can take it back in the phone's settings at any time.</summary>
    bool Allowed { get; }
    /// <summary>Asks the person in the phone's own dialog.</summary>
    Task<HealthAnswer> AskAsync();
    /// <summary>Opens the phone's page where the person can still allow it once the phone no longer asks.</summary>
    void OpenSettings();
    /// <summary>What was measured between two moments, by every app, in any order.</summary>
    Task<IReadOnlyList<HealthReading>> HeartAsync(DateTimeOffset from, DateTimeOffset to, CancellationToken cancel = default);
}

/// <summary>Finds the heart rate a watch measured for exercises and runs that were saved without one, or with a part missing.</summary>
public static class WatchHeart
{
    /// <summary>Health Connect shows an app the 30 days before it was allowed to read, and everything after.</summary>
    static readonly TimeSpan Reach = TimeSpan.FromDays(30);
    /// <summary>This long after a workout its readings can still grow: a watch may send a few at first and all of them later.</summary>
    static readonly TimeSpan Growing = TimeSpan.FromDays(2);
    /// <summary>Sets logged in less time than this were typed in afterwards, so the readings of that moment say nothing about them.</summary>
    static readonly TimeSpan Shortest = TimeSpan.FromMinutes(2);
    /// <summary>A watch that keeps a reading every two minutes tells about an exercise with three of them.</summary>
    const int Least = 3;

    /// <summary>When an exercise or a run was, and what is saved of its heart rate.</summary>
    sealed record Part(string Id, DateTimeOffset From, DateTimeOffset To, HeartStats? Heart, IReadOnlyList<HeartPoint>? Line, int Most);

    /// <summary>One workout that was looked up.</summary>
    /// <param name="Found">Better heart rates than the saved ones, by the id of the entry they belong to.</param>
    /// <param name="New">Whether these are the workout's first.</param>
    /// <param name="Missing">Whether it still has none at all.</param>
    public sealed record Workout(IReadOnlyDictionary<string, HeartTrace> Found, bool New, bool Missing);

    /// <summary>Looks up the workouts one after the other, the newest first, so that each can be saved before the next is read.</summary>
    public static async IAsyncEnumerable<Workout> FindAsync(IHealthStore store, IEnumerable<FitnessEntry> entries, DateTimeOffset now, [EnumeratorCancellation] CancellationToken cancel = default)
    {
        foreach (var parts in Workouts(entries, now).Reverse().ToList())
        {
            // Apps copy from each other, so the same heart can be there twice. The app that knows the most of this workout is enough.
            var readings = (await store.HeartAsync(parts[0].From, parts.Max(part => part.To), cancel).ConfigureAwait(false)).Where(reading => reading.Bpm is >= 25 and <= 250)
                .GroupBy(reading => reading.App).OrderByDescending(app => app.Count()).ThenBy(app => app.Key, StringComparer.Ordinal).FirstOrDefault()?
                .OrderBy(reading => reading.At).Select(reading => (reading.At, reading.Bpm)).ToList() ?? [];
            var found = new Dictionary<string, HeartTrace>();
            foreach (var part in parts)
                if (HeartTrace.From(readings.Where(reading => reading.At >= part.From && reading.At <= part.To).ToList(), part.From, part.To, part.Most, Least) is { } trace && Better(trace, part))
                    found[part.Id] = trace;
            var had = parts.Any(part => part.Heart is not null);
            yield return new(found, !had && found.Count > 0, !had && found.Count == 0);
        }
    }

    /// <summary>The entry as it is now with this heart rate, under its own id.</summary>
    public static PendingFitness? With(FitnessEntry entry, HeartTrace trace) => entry.Kind switch
    {
        "lift" when WorkoutRecents.Read(entry) is { } log => FitnessRecords.Lift(log with { Heart = trace.Stats, HeartLine = trace.Points }, entry.Id),
        "cardio" when Run(entry) is { } run => FitnessRecords.Cardio(run with { Heart = trace.Stats, HeartLine = trace.Points }, entry.Id),
        _ => null
    };

    /// <summary>The exercises and runs a watch may know more about, those of one workout together.</summary>
    static IEnumerable<List<Part>> Workouts(IEnumerable<FitnessEntry> entries, DateTimeOffset now)
    {
        var workout = new List<Part>();
        foreach (var part in entries.Select(Read).OfType<Part>().Where(part => part.To - part.From >= Shortest && part.To <= now
            && part.From > now - Reach && (part.Heart is null || part.To > now - Growing)).OrderBy(part => part.From))
        {
            if (workout.Count > 0 && part.From - workout.Max(before => before.To) > HeartTrace.NewWorkout) { yield return workout; workout = []; }
            workout.Add(part);
        }
        if (workout.Count > 0) yield return workout;
    }

    // Finer or longer than what is saved, and never the one at the cost of the other: a strap's own line stays unless it has a hole.
    static bool Better(HeartTrace trace, Part part)
    {
        if (part.Heart is null || part.Line is not { Count: > 0 } saved) return true;
        var longer = trace.Points[^1].Second - saved[^1].Second;
        return trace.Points.Count >= saved.Count && longer >= -60 && (trace.Points.Count > saved.Count || longer > 60);
    }

    // An exercise lasts from its start to its last set, as when a strap measures it. An imported log has no times.
    static Part? Read(FitnessEntry entry) => entry.Kind switch
    {
        "lift" when WorkoutRecents.Read(entry) is { } log && log.Sets[^1].At is { } end => new(entry.Id, log.When, end, log.Heart, log.HeartLine, HeartTrace.ExercisePoints),
        "cardio" when Run(entry) is { } run => new(entry.Id, run.When, run.When.AddSeconds(run.Seconds), run.Heart, run.HeartLine, HeartTrace.MaxPoints),
        _ => null
    };

    static CardioRun? Run(FitnessEntry entry)
    {
        try { return entry.ToCardioRun(); }
        catch (Exception ex) when (ex is JsonException or KeyNotFoundException or InvalidOperationException or FormatException) { return null; }
    }
}
