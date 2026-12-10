namespace FamilyHub.Client.Core;

/// <summary>One solved puzzle as saved on the server.</summary>
public sealed record SudokuResult(string Seed, SudokuLevel Level, bool Daily, long ActiveMs, int Moves, int Mistakes, int Undos, int NoteToggles,
    string UnitOrder, DateTimeOffset When)
{
    public static SudokuResult? From(FitnessEntry entry)
    {
        if (entry.Kind != "sudoku") return null;
        try
        {
            var data = entry.Data;
            if (!Enum.TryParse<SudokuLevel>(data.GetProperty("level").GetString(), out var level)) return null;
            int Number(string name) => data.TryGetProperty(name, out var value) && value.TryGetInt32(out var number) ? number : 0;
            return new(data.GetProperty("seed").GetString() ?? "", level, data.GetProperty("daily").GetBoolean(), data.GetProperty("active_ms").GetInt64(),
                Number("moves"), Number("mistakes"), Number("undos"), Number("note_toggles"),
                data.TryGetProperty("unit_order", out var order) ? order.GetString() ?? "" : "", entry.When);
        }
        catch (Exception error) when (error is KeyNotFoundException or InvalidOperationException or FormatException) { return null; }
    }
}

public sealed record SudokuLevelStats(SudokuLevel Level, int Solved, long? BestMs, long? AverageMs);

/// <summary>Which kind of unit the player usually finishes first. Needs at least three puzzles that finished a unit.</summary>
public sealed record SudokuStyle(int Rows, int Columns, int Boxes)
{
    public int Total => Rows + Columns + Boxes;
    public string? Favourite => Total < 3 ? null
        : new[] { ("row", Rows), ("column", Columns), ("box", Boxes) }.OrderByDescending(item => item.Item2).First() is var top && top.Item2 * 100 >= Total * 40 ? top.Item1 : "mixed";
    public int Percent(int count) => Total == 0 ? 0 : (int)Math.Round(count * 100.0 / Total);
}

public sealed record SudokuStatistics(
    int Solved, IReadOnlyList<SudokuLevelStats> Levels, int DailyDays, int CurrentStreak, int LongestStreak,
    SudokuStyle Style, double MistakesPerPuzzle, int NotesPercent, double UndosPerPuzzle, long? FastestMs)
{
    public static SudokuStatistics From(IEnumerable<SudokuResult> results, DateOnly today)
    {
        var list = results.GroupBy(result => result.Seed).Select(group => group.OrderBy(result => result.ActiveMs).First()).ToList();
        var levels = Enum.GetValues<SudokuLevel>().Select(level =>
        {
            var at = list.Where(result => result.Level == level).ToList();
            return new SudokuLevelStats(level, at.Count, at.Count == 0 ? null : at.Min(result => result.ActiveMs), at.Count == 0 ? null : (long)at.Average(result => result.ActiveMs));
        }).ToList();
        var days = list.Where(result => result.Daily && result.Seed.Length == 16 && DateOnly.TryParseExact(result.Seed[6..], "yyyy-MM-dd", out _))
            .Select(result => DateOnly.ParseExact(result.Seed[6..], "yyyy-MM-dd")).Distinct().OrderBy(day => day).ToList();
        int longest = 0, run = 0;
        for (var i = 0; i < days.Count; i++)
        {
            run = i > 0 && days[i] == days[i - 1].AddDays(1) ? run + 1 : 1;
            longest = Math.Max(longest, run);
        }
        // The streak is alive if today or yesterday was solved.
        var current = 0;
        var cursor = days.Contains(today) ? today : today.AddDays(-1);
        while (days.Contains(cursor)) { current++; cursor = cursor.AddDays(-1); }
        int rows = 0, columns = 0, boxes = 0;
        foreach (var result in list)
        {
            var first = result.UnitOrder.Split(' ', StringSplitOptions.RemoveEmptyEntries).FirstOrDefault(unit => char.IsLower(unit[0]));
            if (first is null) continue;
            if (first[0] == 'r') rows++; else if (first[0] == 'c') columns++; else if (first[0] == 'b') boxes++;
        }
        var count = Math.Max(1, list.Count);
        return new(list.Count, levels, days.Count, current, longest, new(rows, columns, boxes), list.Sum(result => result.Mistakes) / (double)count,
            (int)Math.Round(list.Count(result => result.NoteToggles > 0) * 100.0 / count), list.Sum(result => result.Undos) / (double)count,
            list.Count == 0 ? null : list.Min(result => result.ActiveMs));
    }
}
