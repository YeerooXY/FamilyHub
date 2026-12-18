using System.Security.Cryptography;
using System.Text;
using System.Text.Json;

namespace FamilyHub.Client.Core;

/// <summary>A game as saved on the device: which puzzle, the groups found in order, the guesses tried and the time spent.</summary>
public sealed record WordFamiliesSave(string Seed, bool Daily, int[] Found, string[] Guesses, int Mistakes, string[] Deal, long ActiveMs, bool Finished);

// One game of Word Families: sixteen words, at most four mistakes. Found groups leave the board in the order found.
public sealed class WordFamiliesGame
{
    private readonly List<int> found = [];
    private readonly List<string> guesses = [];

    public WordFamiliesGame(WordFamiliesPuzzle puzzle, bool daily)
    {
        Puzzle = puzzle;
        Daily = daily;
        Deal = [.. puzzle.Deal];
    }

    public WordFamiliesPuzzle Puzzle { get; }
    public bool Daily { get; }
    public List<string> Deal { get; private set; }
    public IReadOnlyList<int> Found => found;
    public IReadOnlyList<string> Guesses => guesses;
    public int Mistakes { get; private set; }
    public int MistakesLeft => WordFamilies.MistakesAllowed - Mistakes;
    public bool Won => found.Count == 4;
    public bool Lost => Mistakes >= WordFamilies.MistakesAllowed && !Won;
    public bool Finished => Won || Lost;
    public long ActiveMs { get; set; }

    /// <summary>The words still on the board, in their current order.</summary>
    public IEnumerable<string> Remaining => Deal.Where(word => Puzzle.GroupOf(word) is { } group && !found.Contains(group.Level));

    public IEnumerable<WordFamily> FoundGroups => found.Select(level => Puzzle.Groups.First(group => group.Level == level));

    private static string Key(IEnumerable<string> words) => string.Join("|", words.Order(StringComparer.Ordinal));

    public (WordGuess Result, WordFamily? Group) Submit(IReadOnlyCollection<string> picked)
    {
        if (Finished || picked.Count != WordFamilies.Size || picked.Distinct().Count() != WordFamilies.Size) return (WordGuess.Repeated, null);
        var key = Key(picked);
        if (guesses.Contains(key)) return (WordGuess.Repeated, null);
        guesses.Add(key);
        var (group, oneAway) = WordFamilies.Check(Puzzle, picked);
        if (group is not null)
        {
            found.Add(group.Level);
            return (WordGuess.Found, group);
        }
        Mistakes++;
        return (oneAway ? WordGuess.OneAway : WordGuess.Wrong, null);
    }

    public void Shuffle(Random random)
    {
        var rest = Remaining.ToList();
        for (var i = rest.Count - 1; i > 0; i--)
        {
            var j = random.Next(i + 1);
            (rest[i], rest[j]) = (rest[j], rest[i]);
        }
        Deal = [.. Deal.Where(word => !rest.Contains(word)), .. rest];
    }

    public WordFamiliesSave Save() => new(Puzzle.Seed, Daily, [.. found], [.. guesses], Mistakes, [.. Deal], ActiveMs, Finished);

    public static WordFamiliesGame? Restore(WordFamiliesSave save)
    {
        try
        {
            if (string.IsNullOrEmpty(save.Seed) || save.Daily != WordFamilies.TryParseDaily(save.Seed, out _) ||
                save.Deal is not { Length: 16 } || save.Found is null || save.Guesses is null) return null;
            var words = save.Deal.ToHashSet(StringComparer.Ordinal);
            var puzzle = WordFamilies.Generate(save.Seed);
            // An upgrade can happen halfway through either a random game or that day's old deal.
            if (!words.SetEquals(puzzle.Deal)) puzzle = WordFamilies.OriginalPuzzle(save.Seed);
            if (!words.SetEquals(puzzle.Deal)) return null;
            var game = new WordFamiliesGame(puzzle, save.Daily) { Deal = [.. save.Deal], ActiveMs = Math.Max(0, save.ActiveMs), Mistakes = Math.Clamp(save.Mistakes, 0, 4) };
            foreach (var level in save.Found.Where(level => level is >= 1 and <= 4).Distinct()) game.found.Add(level);
            game.guesses.AddRange(save.Guesses.Take(8));
            return game;
        }
        catch (InvalidOperationException) { return null; }
    }

    /// <summary>The finished game for the server, in the same store the Fitness and Sudoku results use.</summary>
    public PendingFitness Result(DateTimeOffset when)
    {
        var data = new Dictionary<string, object>
        {
            ["seed"] = Puzzle.Seed, ["daily"] = Daily, ["won"] = Won, ["mistakes"] = Mistakes,
            ["active_ms"] = Math.Max(1, ActiveMs), ["order"] = string.Concat(found)
        };
        // One id per puzzle: finishing it again on another device replaces the result instead of counting it twice.
        var id = Convert.ToHexString(SHA256.HashData(Encoding.UTF8.GetBytes("wordfamilies|" + Puzzle.Seed))).ToLowerInvariant()[..32];
        return new PendingFitness(id, "wordfamilies", when.ToUnixTimeSeconds(), JsonSerializer.Serialize(data));
    }
}
