namespace FamilyHub.Client.Core;

/// <summary>One solved Shapes board as saved on the server. Results from before the steps were kept have none.</summary>
public sealed record ShapesResult(string Seed, ShapesLevel Level, bool Daily, long ActiveMs, int Moves, int Turns, DateTimeOffset When,
    IReadOnlyList<ShapesStep>? Steps = null, int Hints = 0)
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
                data.GetProperty("active_ms").GetInt64(), Number("moves"), Number("turns"), entry.When,
                data.TryGetProperty("steps", out var steps) ? [.. steps.EnumerateArray().Select(Step)] : null, Number("hints"));
        }
        catch (Exception error) when (error is KeyNotFoundException or InvalidOperationException or FormatException or IndexOutOfRangeException) { return null; }
    }

    private static ShapesStep Step(System.Text.Json.JsonElement step) =>
        new(step[0].GetInt32(), new(step[1].GetInt32(), step[2].GetInt32(), step[3].GetInt32()), step[4].GetInt64());
}

public sealed record ShapesLevelStats(ShapesLevel Level, int Solved, long? BestMs, long? AverageMs);

/// <summary>Totals for the statistics dialog: boards solved per level with best and average times, the daily streak,
/// and how much turning and moving a solve takes. Times count only boards solved without a hint.</summary>
public sealed record ShapesStatistics(int Solved, IReadOnlyList<ShapesLevelStats> Levels, int DailyDays, int CurrentStreak, int LongestStreak,
    double MovesPerBoard, double TurnsPerBoard, long? FastestMs)
{
    public static ShapesStatistics From(IEnumerable<ShapesResult> results, DateOnly today)
    {
        var list = results.GroupBy(result => result.Seed).Select(group => group.OrderBy(result => result.ActiveMs).First()).ToList();
        var levels = Enum.GetValues<ShapesLevel>().Select(level =>
        {
            var at = list.Where(result => (result.Level == ShapesLevel.Hard && HardBoards.Has(result.Seed) ? ShapesLevel.Impossible : result.Level) == level).ToList();
            var times = at.Where(result => result.Hints == 0).Select(result => result.ActiveMs).ToList();
            return new ShapesLevelStats(level, at.Count, times.Count == 0 ? null : times.Min(), times.Count == 0 ? null : (long)times.Average());
        }).ToList();
        var streaks = DailyStreaks.Of(list.Where(result => result.Daily).Select(result => result.Seed), today);
        var count = Math.Max(1, list.Count);
        return new(list.Count, levels, streaks.Days, streaks.Current, streaks.Longest, list.Sum(result => result.Moves) / (double)count,
            list.Sum(result => result.Turns) / (double)count, levels.Min(level => level.BestMs));
    }
}
