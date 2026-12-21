namespace FamilyHub.Client.Core;

/// <summary>Days in a row with the daily board solved. Today's open board does not end the current streak yet.</summary>
public readonly record struct DailyStreaks(int Days, int Current, int Longest)
{
    public static DailyStreaks Of(IEnumerable<string> dailySeeds, DateOnly today)
    {
        var days = dailySeeds.Where(seed => Shapes.TryParseDaily(seed, out _))
            .Select(seed => { Shapes.TryParseDaily(seed, out var day); return day; }).Distinct().OrderBy(day => day).ToList();
        int longest = 0, run = 0;
        for (var i = 0; i < days.Count; i++)
        {
            run = i > 0 && days[i] == days[i - 1].AddDays(1) ? run + 1 : 1;
            longest = Math.Max(longest, run);
        }
        var current = 0;
        var cursor = days.Contains(today) ? today : today.AddDays(-1);
        while (days.Contains(cursor)) { current++; cursor = cursor.AddDays(-1); }
        return new(days.Count, current, longest);
    }
}
