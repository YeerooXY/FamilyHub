using System.Collections.Concurrent;
using System.Globalization;
using System.Text;
using FamilyHub.Client.Core;

namespace FamilyHub.App.Components;

/// <summary>A small picture of a strategy, drawn from its own first board: what it looks at in green, where it leads in yellow.</summary>
public static class TrainingPicture
{
    private static readonly ConcurrentDictionary<string, string> drawn = new();

    public static string Of(string game, TrainingStrategy strategy)
    {
        var key = game + "/" + strategy.Id;
        return drawn.TryGetValue(key, out var picture) ? picture : drawn[key] = game switch { "sudoku" => Sudoku(strategy), "topple" => Topple(strategy), _ => Shape(strategy) };
    }

    private static string Svg(int rows, int columns, string content)
    {
        var side = Math.Max(rows, columns);
        return $"<svg viewBox=\"{Number((columns - side) / 2.0)} {Number((rows - side) / 2.0)} {side} {side}\">{content}</svg>";
    }

    private static string Number(double value) => value.ToString("0.##", CultureInfo.InvariantCulture);
    private static string Tile(int row, int column, string kind, string? style = null) =>
        $"<rect class=\"{kind}\"{(style is null ? "" : $" style=\"{style}\"")} x=\"{Number(column + .05)}\" y=\"{Number(row + .05)}\" width=\".9\" height=\".9\" rx=\".14\"/>";

    private static string Sudoku(TrainingStrategy strategy)
    {
        var lesson = SudokuTraining.Lesson(strategy, 0);
        var content = new StringBuilder();
        for (var cell = 0; cell < 81; cell++)
        {
            var lit = strategy.Id is "only-number" ? cell / 9 == lesson.Cells[0] / 9 || cell % 9 == lesson.Cells[0] % 9
                : strategy.Id is "notes" ? cell / 27 == lesson.Cells[0] / 27 && cell % 9 / 3 == lesson.Cells[0] % 9 / 3
                : SudokuLesson.InHouse(cell, strategy.Id == "x-wing" ? -1 : lesson.House) || lesson.Because.Contains(cell) || lesson.Chains.Any(chain => chain.Any(link => link.Cell == cell)) || lesson.Gone.Any(gone => gone.Cell == cell);
            content.Append(Tile(cell / 9, cell % 9, lesson.Cells.Contains(cell) ? "tr-goal" : lit ? "tr-look" : "tr-rest"));
        }
        return Svg(9, 9, content + "<path d=\"M3 0v9M6 0v9M0 3h9M0 6h9\"/>");
    }

    // The floor from above: the way in green, the hole in yellow.
    private static string Topple(TrainingStrategy strategy)
    {
        var board = ToppleTraining.Lesson(strategy, 0);
        var at = board.Start;
        var way = at.Tiles.ToHashSet();
        foreach (var move in FamilyHub.Client.Core.Topple.Solve(board, at)!) { at = board.After(at, move)!.Value; way.UnionWith(at.Tiles); }
        var content = new StringBuilder();
        for (var row = 0; row < board.Rows; row++)
            for (var column = 0; column < board.Columns; column++)
                if (board.At(new(row, column)) is var kind and not '.') content.Append(Tile(row, column, kind == 'X' ? "tr-goal" : way.Contains(new(row, column)) ? "tr-look" : "tr-rest"));
        return Svg(board.Rows, board.Columns, content.ToString());
    }

    // The solved board with the strategy's piece in its colour.
    private static string Shape(TrainingStrategy strategy)
    {
        var lesson = ShapesTraining.Lesson(strategy, 0);
        var game = new ShapesGame(lesson.Puzzle, false);
        while (ShapesTraining.Show(lesson, game) is { } next) game.Place(next.Piece, next.At);
        var owners = game.Owners();
        var content = new StringBuilder();
        for (var row = 0; row < lesson.Puzzle.Rows; row++)
            for (var column = 0; column < lesson.Puzzle.Columns; column++)
            {
                var at = new Square(row, column);
                if (lesson.Puzzle.Blocked.Contains(at)) continue;
                content.Append(Tile(row, column, lesson.Puzzle.Rings.Contains(at) ? "tr-goal" : owners[row, column] == lesson.Key ? "tr-piece" : "tr-rest"));
            }
        return Svg(lesson.Puzzle.Rows, lesson.Puzzle.Columns, content.ToString());
    }
}
