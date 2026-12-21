using System.Text;
using System.Text.RegularExpressions;

namespace FamilyHub.Client.Core;

/// <summary>A free-play puzzle someone shared: which game, the puzzle itself and the profile that sent it.</summary>
/// <remarks>
/// Puzzle per game: wordle is the five-letter word, word-families its seed, sudoku, shapes and topple "level.seed" (level in lower case).
/// </remarks>
public sealed record SharedGame(string Game, string Puzzle, string From);
public sealed record InboxPuzzle(string Id, string Game, string Puzzle, string From, string Name)
{
    public SharedGame Shared => new(Game, Puzzle, From);
}
public sealed record PuzzleInbox(IReadOnlyList<InboxPuzzle> Puzzles);

public sealed partial class FamilyHubApi
{
    public Task<PuzzleInbox> GetPuzzleInboxAsync(string game, CancellationToken token) =>
        RequestJsonAsync<PuzzleInbox>(HttpMethod.Get, "/api/game-inbox/" + game, cancellationToken: token);

    public Task SendPuzzleAsync(SharedGame game, CancellationToken token) =>
        RequestJsonAsync(HttpMethod.Post, "/api/game-inbox/" + game.Game, new { puzzle = game.Puzzle }, token);

    public Task MarkPuzzleOpenedAsync(InboxPuzzle puzzle, CancellationToken token) =>
        RequestJsonAsync(HttpMethod.Delete, "/api/game-inbox/" + puzzle.Game + "/" + puzzle.Id, new { }, token);
}

/// <summary>
/// Share links for free-play puzzles. A link is an address on the family server (tappable in any chat app), whose page opens the
/// app through familyhub://play/... The puzzle and sender are scrambled into the code so a Wordle link does not show its word.
/// </summary>
public static partial class SharedGames
{
    public static readonly IReadOnlyList<string> Games = ["wordle", "sudoku", "word-families", "shapes", "topple"];
    static readonly byte[] Mask = "FamilyHub shared puzzle"u8.ToArray();

    [GeneratedRegex("^[a-z]{5}$")] private static partial Regex WordleRule();
    [GeneratedRegex("^(easy|medium|hard)\\.[0-9a-f]{32}$")] private static partial Regex SudokuRule();
    [GeneratedRegex("^(easy|medium|hard)\\.[0-9a-f]{16}$")] private static partial Regex ShapesRule();
    [GeneratedRegex("^[0-9a-f]{16}$")] private static partial Regex FamiliesRule();
    [GeneratedRegex("^[A-Za-z0-9_.-]{1,64}$")] private static partial Regex ProfileRule();
    [GeneratedRegex("^[A-Za-z0-9_-]{4,200}$")] private static partial Regex CodeRule();

    public static bool Valid(SharedGame game) => ProfileRule().IsMatch(game.From) && game.Game switch
    {
        "wordle" => WordleRule().IsMatch(game.Puzzle),
        "sudoku" => SudokuRule().IsMatch(game.Puzzle),
        "shapes" or "topple" => ShapesRule().IsMatch(game.Puzzle),
        "word-families" => FamiliesRule().IsMatch(game.Puzzle),
        _ => false
    };

    /// <summary>The web address to send: the server's page for this puzzle.</summary>
    public static string Link(string server, SharedGame game)
    {
        if (!Valid(game)) throw new ArgumentException("Not a shareable puzzle.", nameof(game));
        return server.TrimEnd('/') + "/api/play/" + game.Game + "/" + Code(game);
    }

    /// <summary>The address that opens the app directly.</summary>
    public static string AppLink(SharedGame game) => "familyhub://play/" + game.Game + "/" + Code(game);

    public static string Code(SharedGame game)
    {
        var bytes = Encoding.UTF8.GetBytes(game.Puzzle + "~" + game.From);
        for (var i = 0; i < bytes.Length; i++) bytes[i] ^= Mask[i % Mask.Length];
        return Convert.ToBase64String(bytes).TrimEnd('=').Replace('+', '-').Replace('/', '_');
    }

    /// <summary>Reads a web or app link (…/play/&lt;game&gt;/&lt;code&gt;); null for anything else.</summary>
    public static SharedGame? Parse(string? link)
    {
        if (string.IsNullOrWhiteSpace(link) || link.Length > 600) return null;
        var path = link.Trim().Split('?', '#')[0];
        var at = path.LastIndexOf("play/", StringComparison.Ordinal);
        if (at < 0) return null;
        var parts = path[(at + "play/".Length)..].Trim('/').Split('/');
        if (parts.Length != 2 || !Games.Contains(parts[0]) || !CodeRule().IsMatch(parts[1])) return null;
        try
        {
            var text = parts[1].Replace('-', '+').Replace('_', '/');
            var bytes = Convert.FromBase64String(text.PadRight(text.Length + (4 - text.Length % 4) % 4, '='));
            for (var i = 0; i < bytes.Length; i++) bytes[i] ^= Mask[i % Mask.Length];
            var pieces = Encoding.UTF8.GetString(bytes).Split('~');
            if (pieces.Length != 2) return null;
            var game = new SharedGame(parts[0], pieces[0], pieces[1]);
            return Valid(game) ? game : null;
        }
        catch (FormatException) { return null; }
    }
}
