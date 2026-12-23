namespace FamilyHub.Client.Core;

/// <summary>One point of a heart rate line: seconds from its start. Break: nothing was measured just before it, so no line leads to it.</summary>
public sealed record HeartPoint(double Second, int Bpm, bool Break = false);

/// <summary>The heart rate over a run or a workout, ready to draw: at most <see cref="MaxPoints"/> averaged points, with the highest reading kept.</summary>
public sealed record HeartTrace(HeartStats Stats, double Seconds, IReadOnlyList<HeartPoint> Points)
{
    public const int MaxPoints = 120;
    /// <summary>After this long without a reading, what came before belongs to an earlier workout of the day.</summary>
    static readonly TimeSpan NewWorkout = TimeSpan.FromMinutes(30);

    public HeartPoint Peak => Points.First(point => point.Bpm == Stats.Max);

    /// <summary>The line through the readings, in the order they came; null without enough of them.</summary>
    public static HeartTrace? From(IReadOnlyList<(DateTimeOffset At, int Bpm)> readings, DateTimeOffset from, DateTimeOffset to)
    {
        var first = 0;
        for (var index = 1; index < readings.Count; index++) if (readings[index].At - readings[index - 1].At > NewWorkout) first = index;
        var shown = readings.Skip(first).ToList();
        if (shown.Count < HeartRateSession.MinReadings) return null;
        if (first > 0) from = shown[0].At;
        // It ends at the last reading, so a strap taken off early leaves no empty half.
        var total = Math.Max(1, (Min(to, shown[^1].At) - from).TotalSeconds);
        var width = total / MaxPoints;
        var highest = shown.Max(reading => reading.Bpm);
        var points = new List<HeartPoint>();
        DateTimeOffset? before = null;
        foreach (var part in shown.GroupBy(reading => Math.Clamp((int)((reading.At - from).TotalSeconds / width), 0, MaxPoints - 1)))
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

    static DateTimeOffset Min(DateTimeOffset one, DateTimeOffset other) => one < other ? one : other;
}
