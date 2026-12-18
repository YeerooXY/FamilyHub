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
        var (barriers, open) = (0, 0);
        for (var day = 0; day < 120; day++)
        {
            var date = start.AddDays(day);
            var puzzle = Shapes.Daily(date);
            var (rows, columns, smallest, largest) = Shapes.Size(Shapes.DailyLevel(date));
            Check(puzzle.Rows == rows && puzzle.Columns == columns, "Board size on " + date);
            Check(puzzle.Pieces.Sum(p => p.Cells.Count) == rows * columns - puzzle.Blocked.Count, "Pieces cover every free square on " + date);
            Check(puzzle.Blocked.Distinct().Count() == puzzle.Blocked.Count && puzzle.Blocked.All(cell => puzzle.Blocked.Contains(new(rows - 1 - cell.Row, columns - 1 - cell.Column))),
                "Barriers mirror through the middle on " + date);
            if (puzzle.Blocked.Count > 0) barriers++; else open++;
            Check(puzzle.Pieces.All(p => p.Cells.Count >= smallest && p.Cells.Count <= largest), "Piece sizes on " + date);
            Check(puzzle.Pieces.Select(p => Shapes.Canonical(p.Cells)).Distinct().Count() == puzzle.Pieces.Count, "Every piece has its own shape on " + date);
            Check(puzzle.Pieces.All(p => Connected(p.Cells)), "Every piece is one piece on " + date);
            Check(Shapes.Daily(date).Pieces.Select(p => string.Join(";", p.Cells)).SequenceEqual(puzzle.Pieces.Select(p => string.Join(";", p.Cells))), "Same board every time");
        }
        Check(barriers > 30 && open > 20, $"Some boards have barriers and some do not ({barriers} and {open})");
        // The family shares one board only if every build cuts the same one. Windows and phones once drew different ones, so these
        // two boards are written out. If the generator changes on purpose, raise Shapes.Version and write them again.
        string Board(DateOnly date) => Shapes.Daily(date) is var board ? string.Join(" ", board.Pieces.Select(p => string.Concat(p.Cells.Select(cell => $"{cell.Row}{cell.Column}."))))
            + " | " + string.Concat(board.Blocked.Select(cell => $"{cell.Row}{cell.Column}.")) : "";
        Check(Board(new(2026, 12, 21)) == "00.10.11.21. 01.02.10.11.12. 00.01.02.10. 01.10.11.12. 02.10.11.12.22. 00.01.10. | ", "Easy board changed: " + Board(new(2026, 12, 21)));
        Check(Board(new(2026, 12, 19)) == "00.10.11.20. 01.10.11.21.31.32. 01.10.11.20.21.31. 01.02.10.11.12. 00.01.10.11.20.21. 00.01.02.03. 01.02.10.11. 00.01.10.20. 00.10.11.20.21.22. | 14.52.32.34.", "Hard board changed: " + Board(new(2026, 12, 19)));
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

        // Barriers: no piece goes on one, and the rest of the board still solves around them.
        var walled = Enumerable.Range(0, 60).Select(day => Shapes.Daily(start.AddDays(day))).First(puzzle => puzzle.Blocked.Count > 0);
        var wall = new ShapesGame(walled, true);
        for (var id = 0; id < walled.Pieces.Count; id++)
            for (var row = 0; row < walled.Rows; row++)
                for (var column = 0; column < walled.Columns; column++)
                    if (wall.Place(id, row, column)) { Check(!wall.CellsOf(id, wall[id]).Any(walled.Blocked.Contains), "A piece covers a barrier"); wall.Remove(id); }

        // Turning on the board: the square the piece is held by stays covered, and four turns or two flips end where they began.
        for (var id = 0; id < game.Puzzle.Pieces.Count; id++)
            for (var row = 0; row < game.Puzzle.Rows; row++)
                for (var column = 0; column < game.Puzzle.Columns; column++)
                {
                    if (!game.Place(id, row, column)) continue;
                    var before = game[id];
                    var hold = game.Puzzle.Pieces[id].Held(before.Orientation);
                    Check(game.CellsOf(id, before).Contains(new(hold.Row + row, hold.Column + column)), "A piece is held by one of its squares");
                    var moved = 0;
                    var stayed = true;
                    foreach (var flip in new[] { false, false, false, false, true, true })
                    {
                        if (!(stayed &= game.Reorient(id, flip))) break;
                        var now = game.Puzzle.Pieces[id].Held(game[id].Orientation);
                        moved = Math.Max(moved, Math.Max(Math.Abs(game[id].Row + now.Row - hold.Row - row), Math.Abs(game[id].Column + now.Column - hold.Column - column)));
                        if (!flip && game[id].Orientation == before.Orientation) Check(game[id] == before, "Four turns come back to the same place");
                    }
                    Check(moved <= 1, "A turn moves a piece by at most one square");
                    if (stayed) Check(game[id] == before, "Turns and flips come back to the same place");
                    game.Remove(id);
                    while (game[id].Orientation != 0) game.Reorient(id, game[id].Orientation >= 4);
                }

        // The order: a piece that is moved or taken back counts from when it last went down.
        var ordered = new ShapesGame(Shapes.Generate("check-board", ShapesLevel.Easy), false);
        var solution = ShapesSolver.Solve(ordered.Puzzle)!;
        for (var id = 0; id < 3; id++) Check(ordered.Place(id, solution[id], 1000 * (id + 1)), "A solution piece fits");
        ordered.Remove(0);
        Check(ordered.Place(0, solution[0], 9000), "A piece goes back down");
        Check(ordered.Steps.Select(step => (step.Piece, step.Ms)).SequenceEqual([(1, 2000L), (2, 3000L), (0, 9000L)]), "Steps keep the final order");
        Check(ordered.Owners(1).Cast<int>().Where(owner => owner >= 0).Distinct().SequenceEqual([1]), "The board after one step shows one piece");
        Check(ShapesGame.Restore(ordered.Save())!.Steps.SequenceEqual(ordered.Steps), "A save keeps the order");
        Check(ShapesGame.Restore(ordered.Save() with { Version = 1 }) is null, "A save from the old generator is not laid over a new board");

        // Solving: place every piece where the generator cut it, using a solver over all orientations.
        var solved = new ShapesGame(Shapes.Generate("check-solve", ShapesLevel.Medium), true);
        Check(ShapesSolver.Solve(solved.Puzzle) is { } answer && Apply(solved, answer), "The board can be solved");
        for (var day = 0; day < 21; day++)
            Check(ShapesSolver.Solve(Shapes.Daily(start.AddDays(day))) is { Length: > 0 }, "Daily board solves on day " + day);
        Check(solved.Solved && solved.Owners().Cast<int>().Count(owner => owner < 0) == solved.Puzzle.Blocked.Count, "Only the barriers are uncovered when solved");
        var restored = ShapesGame.Restore(solved.Save())!;
        Check(restored.Solved && restored.Moves == solved.Moves, "A solved save restores");
        Check(solved.Result(DateTimeOffset.UnixEpoch).Kind == "shapes", "The result goes to the server");

        // A result carries the steps, and any device rebuilds the solved board from them.
        var family = new ShapesGame(Shapes.Daily(start), true) { ActiveMs = 61000 };
        var fill = ShapesSolver.Solve(family.Puzzle)!;
        for (var id = fill.Length - 1; id >= 0; id--) family.Place(id, fill[id], 1000 * (fill.Length - id));
        var sent = family.Result(DateTimeOffset.UnixEpoch);
        ShapesResult? Received(string json) => ShapesResult.From(new(sent.Id, sent.Kind, sent.At, System.Text.Json.JsonDocument.Parse(json).RootElement, "june"));
        Check(sent.Id == ShapesGame.ResultId(family.Puzzle.Seed), "The whole family's results for a board share an id");
        Check(ShapesGame.FromResult(Received(sent.DataJson)!) is { Solved: true, ActiveMs: 61000 } rebuilt && rebuilt.Steps.SequenceEqual(family.Steps), "A result rebuilds the board and its order");
        Check(ShapesGame.FromResult(Received(sent.DataJson)! with { Steps = [.. family.Steps.Skip(1)] }) is null, "Steps that leave a gap are not shown");
        Check(ShapesGame.FromResult(Received(sent.DataJson)! with { Steps = null }) is null, "A result from an older app has no steps to show");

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
