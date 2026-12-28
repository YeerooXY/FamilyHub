namespace FamilyHub.Client.Core;

/// <summary>
/// The hard boards of Shapes and Topple changed (owner, 24 Dec 2026). The seed tells which boards it stands for, so links, saved
/// games and the family's results from before still open the board they were made on.
/// </summary>
public static class HardBoards
{
    /// <summary>The first day with the new daily boards. Earlier days keep the ones the family solved.</summary>
    public static readonly DateOnly From = new(2026, 12, 26);
    /// <summary>The first day with the four levels in Shapes and Topple: what was hard is impossible now, and hard lies between it and medium
    /// (owner, 29 Dec 2026). It lies ahead of the release, so that the whole family has the same daily boards.</summary>
    public static readonly DateOnly Levels = new(2027, 1, 1);
    // How a seed for a new free board begins, before and since the four levels.
    private const string Mark = "1101", LevelsMark = "1102";

    public static bool Has(string seed) => Shapes.TryParseDaily(seed, out var day)
        ? day >= From && day < Levels && !Shapes.IsWeekdayDaily(seed, out _)
        : seed.StartsWith(Mark, StringComparison.Ordinal);

    /// <summary>Whether a hard board is one of those between medium and impossible.</summary>
    public static bool Between(string seed) => Shapes.TryParseDaily(seed, out var day)
        ? day >= Levels && !Shapes.IsWeekdayDaily(seed, out _)
        : seed.StartsWith(LevelsMark, StringComparison.Ordinal);

    /// <summary>A seed for a new board of one's own, sixteen characters as the server takes them.</summary>
    public static string NewSeed(bool hard) => ((hard ? LevelsMark : "") + Guid.NewGuid().ToString("N"))[..16];
}
