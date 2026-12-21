namespace FamilyHub.App.Components;

// Every game screen in one list: its view name, its link (#wordle) and the heading that takes focus when it opens.
// The shell checks this list instead of naming each game, and marks the workspace with data-game for the styles.
public static class GameViews
{
    public sealed record Game(string View, string Route, string TitleId);

    public static readonly IReadOnlyList<Game> All =
    [
        new("Wordle", "wordle", "daily-wordle-title"),
        new("Sudoku", "sudoku", "sudoku-title"),
        new("WordFamilies", "word-families", "word-families-title"),
        new("Shapes", "shapes", "shapes-title"),
        new("Topple", "topple", "topple-title"),
    ];

    public static bool Is(string? view) => All.Any(game => game.View == view);

    public static string? TitleId(string? view) => All.FirstOrDefault(game => game.View == view)?.TitleId;

    public static string? FromRoute(string route) => All.FirstOrDefault(game => game.Route == route)?.View;
}
