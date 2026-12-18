using System.Globalization;
using System.Text.Json;

namespace FamilyHub.Client.Core;

// Original FamilyHub boards in the date/answers format used by Eyefyre/NYT-Connections-Answers.
// The daily keeps the four authored groups together. Free play can mix groups from different dates.
internal sealed class WordFamiliesCalendar
{
    public Dictionary<DateOnly, WordGroup[]> Boards { get; } = [];
    public DateOnly FirstDay { get; private set; }

    public static WordFamiliesCalendar Load()
    {
        using var stream = typeof(WordFamilies).Assembly.GetManifestResourceStream("FamilyHub.WordFamilies.Daily")
            ?? throw new InvalidOperationException("The daily word groups are missing.");
        using var json = JsonDocument.Parse(stream);
        var calendar = new WordFamiliesCalendar();
        foreach (var board in json.RootElement.EnumerateArray())
        {
            var date = DateOnly.ParseExact(board.GetProperty("date").GetString()!, "yyyy-MM-dd", CultureInfo.InvariantCulture);
            var groups = board.GetProperty("answers").EnumerateArray().Select(ReadGroup).OrderBy(group => group.Level).ToArray();
            if (!groups.Select(group => group.Level).SequenceEqual([1, 2, 3, 4]) ||
                groups.Any(group => group.Name.Length == 0 || group.Words.Count != 4 || group.Words.Any(string.IsNullOrWhiteSpace)) ||
                groups.SelectMany(group => group.Words).Distinct().Count() != 16 || !calendar.Boards.TryAdd(date, groups))
                throw new InvalidDataException($"Invalid or duplicate Word Families board for {date:yyyy-MM-dd}.");
        }
        calendar.FirstDay = calendar.Boards.Keys.Min();
        return calendar;
    }

    private static WordGroup ReadGroup(JsonElement answer, int index)
    {
        // The archive uses zero-based difficulty, or -1 when only the answer order is available.
        var level = answer.GetProperty("level").GetInt32();
        var words = answer.GetProperty("members").EnumerateArray().Select(word => word.GetString()!.Trim().ToUpperInvariant()).ToArray();
        return new((level == -1 ? index : level) + 1, answer.GetProperty("group").GetString()!.Trim(), words,
            answer.TryGetProperty("rule", out var rule) ? rule.GetString()! : "");
    }
}
