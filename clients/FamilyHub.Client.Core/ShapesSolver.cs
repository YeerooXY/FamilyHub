namespace FamilyHub.Client.Core;

// Finds one way to cover a Shapes board: fill the first empty square with some unused piece in some turn and flip.
// Boards are cut from a solved layout, so a solution always exists; this finds it in milliseconds for 7 by 7.
public static class ShapesSolver
{
    public static Placement[]? Solve(ShapesPuzzle puzzle)
    {
        var owner = new int[puzzle.Rows, puzzle.Columns];
        for (var r = 0; r < puzzle.Rows; r++) for (var c = 0; c < puzzle.Columns; c++) owner[r, c] = -1;
        foreach (var cell in puzzle.Blocked) owner[cell.Row, cell.Column] = int.MaxValue;
        var placed = new Placement[puzzle.Pieces.Count];
        var used = new bool[puzzle.Pieces.Count];
        var shapes = puzzle.Pieces.Select(piece => Enumerable.Range(0, 8).Select(orientation => (orientation, cells: piece.Oriented(orientation)))
            .GroupBy(item => string.Join(";", item.cells)).Select(group => group.First()).ToList()).ToList();
        return Fill(0) ? placed : null;

        bool Fill(int from)
        {
            var at = from;
            while (at < puzzle.Rows * puzzle.Columns && owner[at / puzzle.Columns, at % puzzle.Columns] >= 0) at++;
            if (at == puzzle.Rows * puzzle.Columns) return true;
            var (row, column) = (at / puzzle.Columns, at % puzzle.Columns);
            for (var piece = 0; piece < shapes.Count; piece++)
            {
                if (used[piece]) continue;
                foreach (var (orientation, cells) in shapes[piece])
                {
                    // The first square of a piece (top row, leftmost) goes on the first empty square.
                    var top = row - cells[0].Row;
                    var left = column - cells[0].Column;
                    if (!cells.All(cell => top + cell.Row is var r && left + cell.Column is var c && r >= 0 && c >= 0 && r < puzzle.Rows && c < puzzle.Columns && owner[r, c] < 0)) continue;
                    foreach (var cell in cells) owner[top + cell.Row, left + cell.Column] = piece;
                    used[piece] = true;
                    placed[piece] = new Placement(orientation, top, left);
                    if (Fill(at + 1)) return true;
                    foreach (var cell in cells) owner[top + cell.Row, left + cell.Column] = -1;
                    used[piece] = false;
                }
            }
            return false;
        }
    }
}
