namespace FamilyHub.Client.Core;

/// <summary>
/// The hard boards of Shapes and Topple changed (owner, 24 Dec 2026). The seed tells which boards it stands for, so links, saved
/// games and the family's results from before still open the board they were made on.
/// </summary>
public static class HardBoards
{
    /// <summary>The first day with the new daily boards. Earlier days keep the ones the family solved.</summary>
    public static readonly DateOnly From = new(2026, 12, 26);
    // How a seed for a new free board begins.
    private const string Mark = "1101";

    public static bool Has(string seed) => Shapes.TryParseDaily(seed, out var day)
        ? day >= From && !Shapes.IsWeekdayDaily(seed, out _)
        : seed.StartsWith(Mark, StringComparison.Ordinal);

    /// <summary>A seed for a new board of one's own, sixteen characters as the server takes them.</summary>
    public static string NewSeed(bool hard) => ((hard ? Mark : "") + Guid.NewGuid().ToString("N"))[..16];
}
