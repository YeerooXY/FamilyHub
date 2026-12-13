namespace FamilyHub.Client.Core;

/// <summary>One solved Shapes board as saved on the server.</summary>
public sealed record ShapesResult(string Seed, ShapesLevel Level, bool Daily, long ActiveMs, int Moves, int Turns, DateTimeOffset When)
{
    public static ShapesResult? From(FitnessEntry entry)
    {
        if (entry.Kind != "shapes") return null;
        try
        {
            var data = entry.Data;
            if (!Enum.TryParse<ShapesLevel>(data.GetProperty("level").GetString(), out var level)) return null;
            int Number(string name) => data.TryGetProperty(name, out var value) && value.TryGetInt32(out var number) ? number : 0;
            return new(data.GetProperty("seed").GetString() ?? "", level, data.GetProperty("daily").GetBoolean(),
                data.GetProperty("active_ms").GetInt64(), Number("moves"), Number("turns"), entry.When);
        }
        catch (Exception error) when (error is KeyNotFoundException or InvalidOperationException or FormatException) { return null; }
    }
}

public sealed record ShapesLevelStats(ShapesLevel Level, int Solved, long? BestMs, long? AverageMs);

/// <summary>Totals for the statistics dialog: boards solved per level with best and average times, the daily streak,
/// and how much turning and moving a solve takes.</summary>
public sealed record ShapesStatistics(int Solved, IReadOnlyList<ShapesLevelStats> Levels, int DailyDays, int CurrentStreak, int LongestStreak,
    double MovesPerBoard, double TurnsPerBoard, long? FastestMs)
{
    public static ShapesStatistics From(IEnumerable<ShapesResult> results, DateOnly today)
    {
        var list = results.GroupBy(result => result.Seed).Select(group => group.OrderBy(result => result.ActiveMs).First()).ToList();
        var levels = Enum.GetValues<ShapesLevel>().Select(level =>
        {
            var at = list.Where(result => result.Level == level).ToList();
            return new ShapesLevelStats(level, at.Count, at.Count == 0 ? null : at.Min(result => result.ActiveMs),
                at.Count == 0 ? null : (long)at.Average(result => result.ActiveMs));
        }).ToList();
        var days = list.Where(result => result.Daily && Shapes.TryParseDaily(result.Seed, out _))
            .Select(result => { Shapes.TryParseDaily(result.Seed, out var day); return day; }).Distinct().OrderBy(day => day).ToList();
        int longest = 0, run = 0;
        for (var i = 0; i < days.Count; i++)
        {
            run = i > 0 && days[i] == days[i - 1].AddDays(1) ? run + 1 : 1;
            longest = Math.Max(longest, run);
        }
        var current = 0;
        var cursor = days.Contains(today) ? today : today.AddDays(-1);
        while (days.Contains(cursor)) { current++; cursor = cursor.AddDays(-1); }
        var count = Math.Max(1, list.Count);
        return new(list.Count, levels, days.Count, current, longest, list.Sum(result => result.Moves) / (double)count,
            list.Sum(result => result.Turns) / (double)count, list.Count == 0 ? null : list.Min(result => result.ActiveMs));
    }
}
