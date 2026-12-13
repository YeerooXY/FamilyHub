namespace FamilyHub.Client.Core;

/// <summary>
/// How a keyboard key changes while a guess is revealed. The key turns with the tile that first upgrades it, and turns again
/// if a later tile of the same letter upgrades it further (grey then green, yellow then green). A later tile that ranks lower
/// (green then grey) leaves the key as it is. From is the colour before the first turn and Mid the colour between two turns.
/// </summary>
public sealed record WordleKeyTurn(string From, string? Mid, int FirstMs, int? SecondMs);

public static class WordleKeyTurns
{
    /// <summary>Absent, present and correct in rank order; an unmarked key is "".</summary>
    public static readonly string[] Ranks = ["absent", "present", "correct"];

    public static int Rank(string? mark) => Array.IndexOf(Ranks, mark ?? "");

    /// <summary>The turns for one revealed guess. Tile <c>column</c> starts turning at <c>column * stepMs</c>.</summary>
    public static Dictionary<char, WordleKeyTurn> Plan(IReadOnlyDictionary<char, string> before, string word, IReadOnlyList<string> marks, int stepMs = 300)
    {
        var shown = new Dictionary<char, string>();
        var changes = new Dictionary<char, List<(int Column, string From)>>();
        for (var column = 0; column < word.Length && column < marks.Count; column++)
        {
            var letter = char.ToUpperInvariant(word[column]);
            var current = shown.TryGetValue(letter, out var seen) ? seen : before.GetValueOrDefault(letter) ?? "";
            if (Rank(marks[column]) <= Rank(current)) continue;
            if (!changes.TryGetValue(letter, out var list)) changes[letter] = list = [];
            list.Add((column, current));
            shown[letter] = marks[column];
        }
        // Three tiles of one letter can upgrade a key three times; the first and the last turn carry the story.
        return changes.ToDictionary(pair => pair.Key, pair => pair.Value.Count == 1
            ? new WordleKeyTurn(pair.Value[0].From, null, pair.Value[0].Column * stepMs, null)
            : new WordleKeyTurn(pair.Value[0].From, pair.Value[^1].From, pair.Value[0].Column * stepMs, pair.Value[^1].Column * stepMs));
    }
}
