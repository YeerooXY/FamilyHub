namespace FamilyHub.Client.Core;

/// <summary>A Shapes lesson board: the puzzle, the piece its strategy is about, and a piece that lies wrong at the start.</summary>
public sealed record ShapesLesson(ShapesPuzzle Puzzle, int Key, Placement? Wrong);

public static partial class ShapesTraining
{
    public static ShapesLesson Lesson(TrainingStrategy strategy, int board)
    {
        var parts = strategy.Boards[board].Split('|');
        var rows = parts[0].Split('/');
        var cells = rows.SelectMany((line, row) => line.Select((sign, column) => (Sign: sign, At: new Square(row, column)))).ToList();
        var names = cells.Where(cell => char.IsLetter(cell.Sign)).Select(cell => char.ToUpperInvariant(cell.Sign)).Distinct().Order().ToList();
        // The piece the strategy is about lies somewhere else in the tray on every board.
        int Id(char name) => (name - 'A' + board + 1) % names.Count;
        var pieces = names.Select(name =>
        {
            var own = cells.Where(cell => char.ToUpperInvariant(cell.Sign) == name).ToList();
            var turn = parts[1][name - 'A'] - '0';
            var turned = own.Select(cell => Shapes.Transform(cell.At, turn)).ToList();
            var (top, left) = (turned.Min(cell => cell.Row), turned.Min(cell => cell.Column));
            var dot = own.FindIndex(cell => char.IsLower(cell.Sign));
            return new ShapePiece(Id(name), Shapes.Normalize(turned)) { Dot = dot < 0 ? null : new Square(turned[dot].Row - top, turned[dot].Column - left) };
        }).OrderBy(piece => piece.Id).ToList();
        var puzzle = new ShapesPuzzle($"training-{strategy.Id}-{board}", ShapesLevel.Easy, rows.Length, rows[0].Length, pieces, [.. cells.Where(cell => cell.Sign == '#' || char.IsAsciiDigit(cell.Sign)).Select(cell => cell.At)])
            {
                Rings = [.. cells.Where(cell => cell.Sign == '*').Select(cell => cell.At)],
                Numbers = cells.Where(cell => char.IsAsciiDigit(cell.Sign)).ToDictionary(cell => cell.At, cell => cell.Sign - '0')
            };
        var wrong = strategy.Id == "gap" ? parts[2].Split(',').Select(int.Parse).ToArray() : null;
        return new(puzzle, Id('A'), wrong is null ? null : new(wrong[0], wrong[1], wrong[2]));
    }

    /// <summary>Where a piece goes on a solution that keeps what is down, the strategy's piece first; null when something down has to move.</summary>
    public static (int Piece, Placement At)? Show(ShapesLesson lesson, ShapesGame game)
    {
        var down = lesson.Puzzle.Pieces.Where(piece => game[piece.Id].OnBoard).ToDictionary(piece => piece.Id, piece => game[piece.Id]);
        if (ShapesSolver.Solutions(lesson.Puzzle, 1, down).FirstOrDefault() is not { } solution) return null;
        var next = lesson.Puzzle.Pieces.Select(piece => piece.Id).Where(piece => !game[piece].OnBoard).OrderBy(piece => piece == lesson.Key ? 0 : 1).Cast<int?>().FirstOrDefault();
        return next is { } piece ? (piece, solution[piece]) : null;
    }
}
