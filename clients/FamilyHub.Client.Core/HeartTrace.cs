namespace FamilyHub.Client.Core;

/// <summary>One point of a heart rate line: seconds from its start. Break: nothing was measured just before it, so the line to it is dotted.</summary>
public sealed record HeartPoint(double Second, int Bpm, bool Break = false);

/// <summary>The heart rate over a run or a workout, ready to draw: at most <see cref="MaxPoints"/> averaged points, with the highest reading kept.</summary>
public sealed record HeartTrace(HeartStats Stats, double Seconds, IReadOnlyList<HeartPoint> Points)
{
    public const int MaxPoints = 120;
    /// <summary>After this long without a reading, what came before belongs to an earlier workout of the day.</summary>
    static readonly TimeSpan NewWorkout = TimeSpan.FromMinutes(30);

    /// <summary>The highest reading; null when it belongs to an exercise that saved only its numbers.</summary>
    public HeartPoint? Peak => Points.FirstOrDefault(point => point.Bpm == Stats.Max);

    /// <summary>The line through the readings, in the order they came; null without enough of them.</summary>
    public static HeartTrace? From(IReadOnlyList<(DateTimeOffset At, int Bpm)> readings, DateTimeOffset from, DateTimeOffset to, int most = MaxPoints)
    {
        var first = 0;
        for (var index = 1; index < readings.Count; index++) if (readings[index].At - readings[index - 1].At > NewWorkout) first = index;
        var shown = readings.Skip(first).ToList();
        if (shown.Count < HeartRateSession.MinReadings) return null;
        if (first > 0) from = shown[0].At;
        // It ends at the last reading, so a strap taken off early leaves no empty half.
        var total = Math.Max(1, (Min(to, shown[^1].At) - from).TotalSeconds);
        var width = total / most;
        var highest = shown.Max(reading => reading.Bpm);
        var points = new List<HeartPoint>();
        DateTimeOffset? before = null;
        foreach (var part in shown.GroupBy(reading => Math.Clamp((int)((reading.At - from).TotalSeconds / width), 0, most - 1)))
        {
            // The point with the highest reading sits on it, so the line really reaches the number shown.
            var top = part.Max(reading => reading.Bpm) == highest && points.All(point => point.Bpm != highest);
            var bpm = top ? highest : Math.Min(highest, (int)Math.Round(part.Average(reading => reading.Bpm), MidpointRounding.AwayFromZero));
            var at = top ? part.First(reading => reading.Bpm == highest).At : part.First().At;
            points.Add(new((at - from).TotalSeconds, bpm, before is { } last && (part.First().At - last).TotalSeconds > Math.Max(30, 2 * width)));
            before = part.Last().At;
        }
        return new(new((int)Math.Round(shown.Average(reading => reading.Bpm), MidpointRounding.AwayFromZero), highest), total, points);
    }

    /// <summary>One saved run or exercise as it was measured; null when only its numbers were saved.</summary>
    public static HeartTrace? Saved(HeartStats? stats, IReadOnlyList<HeartPoint>? line) =>
        stats is not null && line is { Count: > 1 } && line[^1].Second > 0 ? new(stats with { Max = line.Max(point => point.Bpm) }, line[^1].Second, line) : null;

    /// <summary>A day's heart rate joined into one line: its exercises, and the runs that followed or came right before them. One saved with only its
    /// numbers is a single point at its average. An exercise or run more than half an hour from the last lifting belongs to another workout.</summary>
    public static HeartTrace? Joined(IEnumerable<LiftLog> lifts, IEnumerable<CardioRun> runs)
    {
        var parts = lifts.Select(lift => Part.Of(lift.When, true, ((lift.Sets.LastOrDefault()?.At ?? lift.When) - lift.When).TotalSeconds, lift.Heart, lift.HeartLine))
            .Concat(runs.Select(run => Part.Of(run.When, false, run.Seconds, run.Heart, run.HeartLine))).OfType<Part>().OrderBy(part => part.When).ToList();
        var groups = new List<List<Part>>();
        foreach (var part in parts)
        {
            if (groups.Count == 0 || part.When - groups[^1][^1].When.AddSeconds(groups[^1][^1].Seconds) > NewWorkout) groups.Add([]);
            groups[^1].Add(part);
        }
        if (groups.LastOrDefault(group => group.Any(part => part.Lift)) is not { } shown) return null;
        var points = new List<HeartPoint>();
        foreach (var (part, index) in shown.Select((part, index) => (part, index)))
        {
            var offset = (part.When - shown[0].When).TotalSeconds;
            var apart = index > 0 && (part.Points.Count == 1 || shown[index - 1].Points.Count == 1 || offset + part.Points[0].Second - points[^1].Second > 60);
            points.AddRange(part.Points.Select((point, at) => point with { Second = point.Second + offset, Break = point.Break || at == 0 && apart }));
        }
        if (points.Count < 2 || points[^1].Second <= 0) return null;
        var average = shown.Sum(part => part.Stats.Average * part.Seconds) / shown.Sum(part => part.Seconds);
        return new(new((int)Math.Round(average, MidpointRounding.AwayFromZero), shown.Max(part => part.Stats.Max)), points[^1].Second, points);
    }

    sealed record Part(DateTimeOffset When, bool Lift, HeartStats Stats, double Seconds, IReadOnlyList<HeartPoint> Points)
    {
        public static Part? Of(DateTimeOffset when, bool lift, double seconds, HeartStats? stats, IReadOnlyList<HeartPoint>? line) =>
            Saved(stats, line) is { } trace ? new(when, lift, trace.Stats, trace.Seconds, trace.Points)
            : stats is null ? null : new(when, lift, stats, Math.Max(1, seconds), [new(Math.Max(0, seconds) / 2, stats.Average)]);
    }

    static DateTimeOffset Min(DateTimeOffset one, DateTimeOffset other) => one < other ? one : other;
}
