using FamilyHub.Client.Core;

internal static class ShapesChecks
{
    public static int Run()
    {
        var checks = 0;
        void Check(bool value, string message) { if (!value) throw new Exception(message); checks++; }

        // Turning and flipping: four turns come back, a flip twice comes back, and every orientation keeps the shape.
        var ell = new[] { new Square(0, 0), new Square(1, 0), new Square(2, 0), new Square(2, 1) };
        for (var o = 0; o < 8; o++)
        {
            Check(Shapes.Turned(Shapes.Turned(Shapes.Turned(Shapes.Turned(o)))) == o, "Four turns return to " + o);
            Check(Shapes.Flipped(Shapes.Flipped(o)) == o, "Two flips return to " + o);
            Check(Shapes.Canonical(ell.Select(cell => Shapes.Transform(cell, o))) == Shapes.Canonical(ell), "Orientation " + o + " is the same shape");
        }
        var piece = new ShapePiece(0, ell);
        // A quarter turn clockwise lays the L on its back: three across, the foot hanging below the left end.
        Check(piece.Oriented(Shapes.Turned(0)).SequenceEqual([new Square(0, 0), new Square(0, 1), new Square(0, 2), new Square(1, 0)]), "A turn is clockwise");
        // A flip mirrors left to right: the foot moves to the other side.
        Check(piece.Oriented(Shapes.Flipped(0)).SequenceEqual([new Square(0, 1), new Square(1, 1), new Square(2, 0), new Square(2, 1)]), "A flip mirrors");
        // Flipping then turning is the same as turning back then flipping.
        Check(piece.Oriented(Shapes.Turned(Shapes.Flipped(0))).SequenceEqual(piece.Oriented(Shapes.Flipped(Shapes.Turned(Shapes.Turned(Shapes.Turned(0)))))), "Turns and flips compose");

        // A year of daily boards: the right size per weekday, pieces of different shapes within the size limits, covering the board exactly.
        var start = new DateOnly(2026, 12, 13);
        for (var day = 0; day < 120; day++)
        {
            var date = start.AddDays(day);
            var puzzle = Shapes.Daily(date);
            var (rows, columns, smallest, largest) = Shapes.Size(Shapes.DailyLevel(date));
            Check(puzzle.Rows == rows && puzzle.Columns == columns, "Board size on " + date);
            Check(puzzle.Pieces.Sum(p => p.Cells.Count) == rows * columns, "Pieces cover the board on " + date);
            Check(puzzle.Pieces.All(p => p.Cells.Count >= smallest && p.Cells.Count <= largest), "Piece sizes on " + date);
            Check(puzzle.Pieces.Select(p => Shapes.Canonical(p.Cells)).Distinct().Count() == puzzle.Pieces.Count, "Every piece has its own shape on " + date);
            Check(puzzle.Pieces.All(p => Connected(p.Cells)), "Every piece is one piece on " + date);
            Check(Shapes.Daily(date).Pieces.Select(p => string.Join(";", p.Cells)).SequenceEqual(puzzle.Pieces.Select(p => string.Join(";", p.Cells))), "Same board every time");
        }
        Check(Shapes.DailyLevel(new DateOnly(2026, 12, 14)) == ShapesLevel.Easy && Shapes.DailyLevel(new DateOnly(2026, 12, 13)) == ShapesLevel.Hard, "Weekday levels");

        // Playing: a piece fits only inside the board and over free cells; turning on the board keeps it there if it fits.
        var game = new ShapesGame(Shapes.Generate("check-board", ShapesLevel.Easy), false);
        var first = game.Puzzle.Pieces[0];
        Check(!game.Place(0, game.Puzzle.Rows, 0) && !game[0].OnBoard, "Outside the board does not fit");
        Check(game.Place(0, 0, 0) && game[0].OnBoard, "A piece is placed");
        var covered = game.CellsOf(0, game[0]).First();
        var overlapping = false;
        for (var row = -3; row < game.Puzzle.Rows; row++)
            for (var column = -3; column < game.Puzzle.Columns; column++)
                if (game.Place(1, row, column)) { overlapping |= game.CellsOf(1, game[1]).Contains(covered); game.Remove(1); }
        Check(!overlapping, "Pieces never overlap");
        game.Remove(0);
        Check(!game[0].OnBoard && game.PlacedCount == 0, "A piece goes back to the tray");

        // Solving: place every piece where the generator cut it, using a solver over all orientations.
        var solved = new ShapesGame(Shapes.Generate("check-solve", ShapesLevel.Medium), true);
        Check(ShapesSolver.Solve(solved.Puzzle) is { } answer && Apply(solved, answer), "The board can be solved");
        for (var day = 0; day < 21; day++)
            Check(ShapesSolver.Solve(Shapes.Daily(start.AddDays(day))) is { Length: > 0 }, "Daily board solves on day " + day);
        Check(solved.Solved && solved.Owners().Cast<int>().All(owner => owner >= 0), "Every cell is covered when solved");
        var restored = ShapesGame.Restore(solved.Save())!;
        Check(restored.Solved && restored.Moves == solved.Moves, "A solved save restores");
        Check(solved.Result(DateTimeOffset.UnixEpoch).Kind == "shapes", "The result goes to the server");

        // Statistics.
        var today = new DateOnly(2026, 12, 20);
        ShapesResult Daily(int ago, ShapesLevel level, long ms) => new(Shapes.DailySeed(today.AddDays(-ago)), level, true, ms, 20, 6, DateTimeOffset.UnixEpoch);
        var stats = ShapesStatistics.From([Daily(0, ShapesLevel.Hard, 300000), Daily(1, ShapesLevel.Medium, 200000), Daily(3, ShapesLevel.Easy, 90000),
            new("free-1", ShapesLevel.Easy, false, 60000, 10, 2, DateTimeOffset.UnixEpoch)], today);
        Check(stats.Solved == 4 && stats.CurrentStreak == 2 && stats.LongestStreak == 2 && stats.DailyDays == 3, "Shapes totals and streak");
        Check(stats.Levels[0].Solved == 2 && stats.Levels[0].BestMs == 60000 && stats.FastestMs == 60000, "Shapes per-level times");
        return checks;
    }

    private static bool Connected(IReadOnlyList<Square> cells)
    {
        var seen = new HashSet<Square> { cells[0] };
        var stack = new Stack<Square>([cells[0]]);
        while (stack.TryPop(out var cell))
            foreach (var next in cells.Where(other => Math.Abs(other.Row - cell.Row) + Math.Abs(other.Column - cell.Column) == 1))
                if (seen.Add(next)) stack.Push(next);
        return seen.Count == cells.Count;
    }

    // Plays a solution the way a person would: turn each piece to its orientation, then place it.
    private static bool Apply(ShapesGame game, Placement[] answer)
    {
        for (var piece = 0; piece < answer.Length; piece++)
        {
            if (answer[piece].Orientation >= 4) game.Reorient(piece, true);
            while (game[piece].Orientation != answer[piece].Orientation) game.Reorient(piece, false);
            if (!game.Place(piece, answer[piece].Row, answer[piece].Column)) return false;
        }
        return true;
    }
}
