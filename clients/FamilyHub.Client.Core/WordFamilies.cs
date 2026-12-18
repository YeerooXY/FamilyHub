using System.Globalization;
using System.Text;

namespace FamilyHub.Client.Core;

/// <summary>One group of the bank: its level (1 plainest to 4 trickiest), its name, every word it could claim, and an optional rule.</summary>
public sealed record WordGroup(int Level, string Name, IReadOnlyList<string> Words, string Rule);

/// <summary>A group as one puzzle shows it: four of the group's words.</summary>
public sealed record WordFamily(int Level, string Name, IReadOnlyList<string> Words);

/// <summary>Four groups, one of each level, and the sixteen words in the order they are dealt.</summary>
public sealed record WordFamiliesPuzzle(string Seed, IReadOnlyList<WordFamily> Groups, IReadOnlyList<string> Deal)
{
    public WordFamily? GroupOf(string word) => Groups.FirstOrDefault(group => group.Words.Contains(word));
}

public enum WordGuess { Found, OneAway, Wrong, Repeated }

// Word Families: sixteen words that sort into four groups of four. The same seed always deals the same puzzle on every
// device, so the family shares one daily puzzle without a server round trip (same approach as Sudoku).
public static class WordFamilies
{
    public const int Size = 4, MistakesAllowed = 4;
    private static readonly DateOnly Epoch = new(2026, 1, 1);
    // Keep the original bank and its order for games saved before the calendar was added.
    private static readonly Lazy<IReadOnlyList<WordGroup>> original = new(LoadBank);
    private static readonly Lazy<WordFamiliesCalendar> calendar = new(WordFamiliesCalendar.Load);
    private static readonly Lazy<IReadOnlyList<WordGroup>> bank = new(() =>
        [.. original.Value, .. calendar.Value.Boards.Values.SelectMany(groups => groups)]);

    public static IReadOnlyList<WordGroup> Bank => bank.Value;

    public static string DailySeed(DateOnly day) => "daily-" + day.ToString("yyyy-MM-dd", CultureInfo.InvariantCulture);

    public static bool TryParseDaily(string seed, out DateOnly day)
    {
        day = default;
        return seed.StartsWith("daily-", StringComparison.Ordinal) &&
            DateOnly.TryParseExact(seed["daily-".Length..], "yyyy-MM-dd", CultureInfo.InvariantCulture, DateTimeStyles.None, out day);
    }

    public static WordFamiliesPuzzle Daily(DateOnly day)
    {
        var seed = DailySeed(day);
        if (calendar.Value.Boards.TryGetValue(day, out var groups))
            return Deal(seed, groups.Select(group => new WordFamily(group.Level, group.Name, group.Words)).ToArray(), new Random(StableHash(seed)));

        return Build(seed, day.DayNumber - Epoch.DayNumber, day < calendar.Value.FirstDay ? original.Value : Bank);
    }

    public static WordFamiliesPuzzle Generate(string seed) => TryParseDaily(seed, out var day) ? Daily(day) : Build(seed, null, Bank);

    internal static WordFamiliesPuzzle OriginalPuzzle(string seed) =>
        Build(seed, TryParseDaily(seed, out var day) ? day.DayNumber - Epoch.DayNumber : null, original.Value);

    // Outside the calendar the daily steps through each level's shuffled deck one group a day.
    // A free-play puzzle picks groups at random. Either way a set of groups is kept only if every group still has four
    // words that no other group in the set claims.
    private static WordFamiliesPuzzle Build(string seed, int? dayIndex, IReadOnlyList<WordGroup> source)
    {
        var decks = Enumerable.Range(1, 4).Select(level =>
        {
            var deck = source.Where(group => group.Level == level).ToList();
            Shuffle(deck, new Random(StableHash("deck-" + level)));
            return deck;
        }).ToArray();
        var random = new Random(StableHash(seed));
        for (var attempt = 0; attempt < 2000; attempt++)
        {
            var groups = new WordGroup[4];
            for (var level = 0; level < 4; level++)
            {
                var deck = decks[level];
                groups[level] = dayIndex is { } index
                    ? deck[(int)(((long)index + (long)attempt * (level + 1)) % deck.Count + deck.Count) % deck.Count]
                    : deck[random.Next(deck.Count)];
            }
            var families = new List<WordFamily>();
            foreach (var group in groups)
            {
                var usable = group.Words.Where(word => groups.All(other => other == group || !Blocks(other, word))).ToList();
                if (usable.Count < Size) break;
                Shuffle(usable, random);
                families.Add(new(group.Level, group.Name, usable.Take(Size).ToArray()));
            }
            if (families.Count < 4) continue;
            return Deal(seed, families, random);
        }
        throw new InvalidOperationException("The word bank has no four groups that fit together.");
    }

    private static WordFamiliesPuzzle Deal(string seed, IReadOnlyList<WordFamily> families, Random random)
    {
        var deal = families.SelectMany(family => family.Words).ToList();
        Shuffle(deal, random);
        return new(seed, families, deal);
    }

    /// <summary>True when the group lists the word or its rule claims it, so the word cannot appear in another group of the same puzzle.</summary>
    public static bool Blocks(WordGroup group, string word)
    {
        if (group.Words.Contains(word)) return true;
        if (group.Rule.Length == 0) return false;
        var plain = Plain(word);
        var (kind, value) = group.Rule.IndexOf('=') is var at and >= 0 ? (group.Rule[..at], group.Rule[(at + 1)..]) : (group.Rule, "");
        return kind switch
        {
            "contains" => value.Split(',').Any(part => plain.Contains(part, StringComparison.Ordinal)),
            "starts" => value.Split(',').Any(part => plain.StartsWith(part, StringComparison.Ordinal)),
            "ends" => value.Split(',').Any(part => plain.EndsWith(part, StringComparison.Ordinal)),
            "letters" => plain.Length > 0 && plain.All(value.Contains),
            "change" => plain.Length == value.Length && plain.Where((letter, i) => letter != value[i]).Count() == 1,
            "anagram" => value.Split(',').Any(target => Sorted(target) == Sorted(plain)),
            "palindrome" => plain.Length >= 3 && plain.SequenceEqual(plain.Reverse()),
            "allvowels" => "AEIOU".All(plain.Contains),
            "novowels" => plain.Length > 0 && !plain.Any("AEIOU".Contains),
            _ => false
        };
    }

    /// <summary>The words' own check against their group's rule, used by the tests to catch a mistyped bank entry.</summary>
    public static bool FitsOwnRule(WordGroup group, string word) =>
        group.Rule.Length == 0 || Blocks(group with { Words = [] }, word);

    public static string Plain(string word)
    {
        var text = new StringBuilder();
        foreach (var letter in word.Normalize(NormalizationForm.FormD))
            if (char.IsLetter(letter) && CharUnicodeInfo.GetUnicodeCategory(letter) != UnicodeCategory.NonSpacingMark)
                text.Append(char.ToUpperInvariant(letter));
        return text.ToString();
    }

    private static string Sorted(string word) => new(word.OrderBy(letter => letter).ToArray());

    /// <summary>Which group four picked words make, or how close they came.</summary>
    public static (WordFamily? Group, bool OneAway) Check(WordFamiliesPuzzle puzzle, IReadOnlyCollection<string> picked)
    {
        var best = puzzle.Groups.Select(group => (group, count: picked.Count(group.Words.Contains))).MaxBy(item => item.count);
        return best.count == Size ? (best.group, false) : (null, best.count == Size - 1);
    }

    private static IReadOnlyList<WordGroup> LoadBank()
    {
        using var stream = typeof(WordFamilies).Assembly.GetManifestResourceStream("FamilyHub.WordFamilies.Bank")
            ?? throw new InvalidOperationException("The word bank is missing.");
        using var reader = new StreamReader(stream, Encoding.UTF8);
        var groups = new List<WordGroup>();
        while (reader.ReadLine() is { } line)
        {
            var parts = line.Split('|');
            if (parts.Length < 3 || !int.TryParse(parts[0], out var level) || level is < 1 or > 4) continue;
            groups.Add(new(level, parts[1], parts[2].Split(',', StringSplitOptions.RemoveEmptyEntries | StringSplitOptions.TrimEntries),
                parts.Length > 3 ? parts[3].Trim() : ""));
        }
        return groups;
    }

    private static void Shuffle<T>(IList<T> items, Random random)
    {
        for (var i = items.Count - 1; i > 0; i--)
        {
            var j = random.Next(i + 1);
            (items[i], items[j]) = (items[j], items[i]);
        }
    }

    // string.GetHashCode changes between runs, so seeds use FNV-1a.
    private static int StableHash(string text)
    {
        var hash = 2166136261u;
        foreach (var letter in text) hash = (hash ^ letter) * 16777619u;
        return (int)(hash & 0x7fffffff);
    }
}
