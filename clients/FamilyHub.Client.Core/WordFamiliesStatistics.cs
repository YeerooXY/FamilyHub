namespace FamilyHub.Client.Core;

/// <summary>One finished Word Families game as saved on the server.</summary>
public sealed record WordFamiliesResult(string Seed, bool Daily, bool Won, int Mistakes, long ActiveMs, string Order, DateTimeOffset When)
{
    public static WordFamiliesResult? From(FitnessEntry entry)
    {
        if (entry.Kind != "wordfamilies") return null;
        try
        {
            var data = entry.Data;
            return new(data.GetProperty("seed").GetString() ?? "", data.GetProperty("daily").GetBoolean(), data.GetProperty("won").GetBoolean(),
                data.GetProperty("mistakes").GetInt32(), data.GetProperty("active_ms").GetInt64(),
                data.TryGetProperty("order", out var order) ? order.GetString() ?? "" : "", entry.When);
        }
        catch (Exception error) when (error is KeyNotFoundException or InvalidOperationException or FormatException) { return null; }
    }
}

/// <summary>
/// Totals for the statistics dialog. Mistakes holds wins by mistakes made (0 to 3) and, last, the games lost.
/// The streak counts daily puzzles won on consecutive days, and is still alive if today's has not been played yet.
/// </summary>
public sealed record WordFamiliesStatistics(int Played, int Won, int WinPercent, int Perfect, int CurrentStreak, int LongestStreak,
    IReadOnlyList<int> Mistakes, long? AverageMs, long? FastestMs, int HardestFirst, IReadOnlyList<int> FoundFirst)
{
    public static WordFamiliesStatistics From(IEnumerable<WordFamiliesResult> results, DateOnly today)
    {
        var list = results.GroupBy(result => result.Seed).Select(group => group.OrderByDescending(result => result.Won).First()).ToList();
        var won = list.Where(result => result.Won).ToList();
        var mistakes = new int[5];
        foreach (var result in list) mistakes[result.Won ? Math.Clamp(result.Mistakes, 0, 3) : 4]++;
        var days = list.Where(result => result.Won && result.Daily && WordFamilies.TryParseDaily(result.Seed, out _))
            .Select(result => { WordFamilies.TryParseDaily(result.Seed, out var day); return day; }).Distinct().OrderBy(day => day).ToList();
        int longest = 0, run = 0;
        for (var i = 0; i < days.Count; i++)
        {
            run = i > 0 && days[i] == days[i - 1].AddDays(1) ? run + 1 : 1;
            longest = Math.Max(longest, run);
        }
        var current = 0;
        var cursor = days.Contains(today) ? today : today.AddDays(-1);
        while (days.Contains(cursor)) { current++; cursor = cursor.AddDays(-1); }
        var foundFirst = new int[4];
        foreach (var result in list)
            if (result.Order.Length > 0 && result.Order[0] is >= '1' and <= '4') foundFirst[result.Order[0] - '1']++;
        return new(list.Count, won.Count, list.Count == 0 ? 0 : (int)Math.Round(won.Count * 100.0 / list.Count),
            won.Count(result => result.Mistakes == 0), current, longest, mistakes,
            won.Count == 0 ? null : (long)won.Average(result => result.ActiveMs), won.Count == 0 ? null : won.Min(result => result.ActiveMs),
            foundFirst[3], foundFirst);
    }
}

/// <summary>One bar of a distribution: games whose value falls in [From, To), and whether this game is one of them.</summary>
public sealed record WordFamiliesBar(long From, long To, int Games, bool Yours);

/// <summary>
/// A finished game set against the player's own other games, shown beside the board: the spread of solve times with this
/// game's bar marked, the share of other solves it beat, and the same for mistakes (a lost game counts as four).
/// </summary>
public sealed record WordFamiliesComparison(long? YourMs, IReadOnlyList<WordFamiliesBar> Times, int? FasterThan, long? AverageMs,
    int YourMistakes, IReadOnlyList<WordFamiliesBar> Mistakes, int? FewerThan, double AverageMistakes, int Others)
{
    const int MostBars = 10;
    static readonly long[] Steps = [1000, 2000, 5000, 10000, 15000, 30000, 60000, 120000, 300000, 600000, 1800000, 3600000];

    public static WordFamiliesComparison From(IEnumerable<WordFamiliesResult> results, WordFamiliesResult game)
    {
        var others = results.Where(result => result.Seed != game.Seed).GroupBy(result => result.Seed)
            .Select(group => group.OrderByDescending(result => result.Won).First()).ToList();
        var all = others.Append(game).ToList();
        static int Mistakes(WordFamiliesResult result) => result.Won ? Math.Clamp(result.Mistakes, 0, 3) : WordFamilies.MistakesAllowed;

        var solved = all.Where(result => result.Won).Select(result => Math.Max(0, result.ActiveMs)).ToList();
        var times = new List<WordFamiliesBar>();
        if (solved.Count > 0)
        {
            var (low, high) = (solved.Min(), solved.Max());
            var step = Steps.FirstOrDefault(size => (high / size - low / size) < MostBars, Steps[^1]);
            for (var from = low / step * step; from <= high; from += step)
                times.Add(new(from, from + step, solved.Count(ms => ms >= from && ms < from + step),
                    game.Won && game.ActiveMs >= from && game.ActiveMs < from + step));
        }
        var otherSolves = others.Where(result => result.Won).ToList();
        int? Share(int count, int of) => of == 0 ? null : (int)Math.Round(count * 100.0 / of);

        var mine = Mistakes(game);
        var mistakes = Enumerable.Range(0, WordFamilies.MistakesAllowed + 1)
            .Select(count => new WordFamiliesBar(count, count + 1, all.Count(result => Mistakes(result) == count), count == mine)).ToList();
        return new(game.Won ? game.ActiveMs : null, times,
            game.Won ? Share(otherSolves.Count(result => result.ActiveMs > game.ActiveMs), otherSolves.Count) : null,
            solved.Count == 0 ? null : (long)solved.Average(),
            mine, mistakes, Share(others.Count(result => Mistakes(result) > mine), others.Count),
            all.Average(result => (double)Mistakes(result)), others.Count);
    }
}
