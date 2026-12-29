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

        checks += Hard();
        checks += Hints();

        // Statistics.
        var today = new DateOnly(2026, 12, 20);
        ShapesResult Daily(int ago, ShapesLevel level, long ms) => new(Shapes.DailySeed(today.AddDays(-ago)), level, true, ms, 20, 6, DateTimeOffset.UnixEpoch);
        var stats = ShapesStatistics.From([Daily(0, ShapesLevel.Hard, 300000), Daily(1, ShapesLevel.Medium, 200000), Daily(3, ShapesLevel.Easy, 90000),
            new("free-1", ShapesLevel.Easy, false, 60000, 10, 2, DateTimeOffset.UnixEpoch)], today);
        Check(stats.Solved == 4 && stats.CurrentStreak == 2 && stats.LongestStreak == 2 && stats.DailyDays == 3, "Shapes totals and streak");
        Check(stats.Levels[0].Solved == 2 && stats.Levels[0].BestMs == 60000 && stats.FastestMs == 60000, "Shapes per-level times");
        var helped = ShapesStatistics.From([Daily(0, ShapesLevel.Hard, 300000) with { Hints = 1 }, Daily(1, ShapesLevel.Easy, 90000), Daily(2, ShapesLevel.Easy, 20000) with { Hints = 3 }], today);
        Check(helped.Solved == 3 && helped.CurrentStreak == 3 && helped.Levels[0] is { Solved: 2, BestMs: 90000, AverageMs: 90000 } && helped.Levels[2] is { Solved: 1, BestMs: null, AverageMs: null }
            && helped.FastestMs == 90000, "A board solved with a hint counts, its time does not");
        return checks;
    }

    // Hint: following it from any position fills the board, and a position that cannot be filled names the pieces to move.
    private static int Hints()
    {
        var checks = 0;
        void Check(bool value, string message) { if (!value) throw new Exception(message); checks++; }
        // Asks for a hint and does what it says until the board is solved.
        int Follow(ShapesGame game, IReadOnlyList<Placement[]> solutions, string board)
        {
            var asked = 0;
            while (!game.Solved)
            {
                Check(++asked <= 3 * game.Puzzle.Pieces.Count, "Hints go on for ever on " + board);
                var hint = ShapesHints.For(game, solutions, null)!;
                if (hint.Piece is { } piece) Check(!hint.Stays && !game[piece].OnBoard && game.Place(piece, hint.At), "A hint does not fit on " + board);
                else
                {
                    Check(hint.Misplaced.Count > 0 && hint.Misplaced.All(wrong => game[wrong].OnBoard), "Pieces to move are on the board on " + board);
                    foreach (var wrong in hint.Misplaced) game.Remove(wrong);
                }
            }
            return asked;
        }

        var stuck = 0;
        for (var i = 0; i < 90; i++)
        {
            var level = (ShapesLevel)(i % 4);
            var puzzle = Shapes.Daily(HardBoards.From.AddDays(i), level);
            var board = puzzle.Seed;
            var solutions = ShapesHints.Solutions(puzzle);
            Check(solutions.Count is > 0 and < ShapesHints.Most && (level < ShapesLevel.Hard || solutions.Count == 1), $"{board} has {solutions.Count} solutions");
            Check(Follow(new(puzzle, true), solutions, board) == puzzle.Pieces.Count, "One hint for every piece solves " + board);

            // A picked piece gets a place of its own, the one that keeps the most solutions, and stays there once it lies there.
            var game = new ShapesGame(puzzle, true);
            var picked = i % puzzle.Pieces.Count;
            var first = ShapesHints.For(game, solutions, picked)!;
            Check(first.Piece == picked && !first.Stays && game.Place(picked, first.At), "A place for the picked piece on " + board);
            Check(ShapesHints.For(game, solutions, picked) is { Stays: true } same && same.Piece == picked, "The picked piece can stay on " + board);
            Check(ShapesHints.For(game, solutions, null) is { Piece: { } next } && next != picked, "Without a pick a piece from the tray is chosen on " + board);

            // Fill the board carelessly, each piece on the first place it fits, and ask from there.
            var careless = new ShapesGame(puzzle, true);
            foreach (var piece in puzzle.Pieces)
                for (var at = 0; at < puzzle.Rows * puzzle.Columns * 8 && !careless[piece.Id].OnBoard; at++)
                    careless.Place(piece.Id, new(at % 8, at / 8 / puzzle.Columns, at / 8 % puzzle.Columns));
            if (ShapesHints.For(careless, solutions, null) is { Piece: null } wrong)
            {
                stuck++;
                var tray = puzzle.Pieces.FirstOrDefault(piece => !careless[piece.Id].OnBoard)?.Id;
                Check(ShapesHints.For(careless, solutions, tray)!.Misplaced.SequenceEqual(wrong.Misplaced), "A picked tray piece gets the same answer on " + board);
                // The ones left alone are part of a solution, so one more hint always finds a place.
                foreach (var piece in wrong.Misplaced) careless.Remove(piece);
                Check(ShapesHints.For(careless, solutions, null) is { Piece: not null }, "The board can be filled once the named pieces are off on " + board);
            }
            Follow(careless, solutions, board);
        }
        Check(stuck > 60, $"Careless boards cannot be filled ({stuck})");

        // A placed piece in the wrong spot, picked: the others are fine, so it gets another place.
        var medium = Shapes.Generate("check-hint", ShapesLevel.Medium);
        var ways = ShapesHints.Solutions(medium);
        var moved = new ShapesGame(medium, false);
        for (var id = 0; id < 3; id++) moved.Place(id, ways[0][id]);
        moved.Remove(2);
        for (var at = 0; at < 36 * 8 && !moved[2].OnBoard; at++)
        {
            moved.Place(2, new(at % 8, at / 8 / 6, at / 8 % 6));
            if (moved[2].OnBoard && ShapesHints.For(moved, ways, 2)!.Stays) moved.Remove(2);
        }
        Check(ShapesHints.For(moved, ways, 2) is { Piece: 2, Stays: false } better && moved.Place(2, better.At) && ShapesHints.For(moved, ways, 2)!.Stays, "A misplaced piece gets another place");

        // Hard boards from before the rings can have more solutions than are counted; hints still work on them.
        var many = Enumerable.Range(0, 60).Select(i => Shapes.Generate("old-" + i, ShapesLevel.Hard)).First(board => ShapesHints.Solutions(board).Count == ShapesHints.Most);
        Check(Follow(new(many, false), ShapesHints.Solutions(many), many.Seed) == many.Pieces.Count, "Hints solve a board with very many solutions");

        // The number of hints goes along with the save and the result; without any, the result is what older servers take.
        Check(!moved.Result(DateTimeOffset.UnixEpoch).DataJson.Contains("hints"), "No hints, no mention of them");
        moved.Hints = 2;
        Check(ShapesGame.Restore(moved.Save())!.Hints == 2 && moved.Result(DateTimeOffset.UnixEpoch).DataJson.Contains("\"hints\":2"), "Hints are kept and sent");
        return checks;
    }

    // The hard boards since 26 Dec 2026: eleven pieces, rings between dotted ends, and exactly one solution.
    private static int Hard()
    {
        var checks = 0;
        void Check(bool value, string message) { if (!value) throw new Exception(message); checks++; }

        // Boards from before stay as they were: earlier days, and links and saves with a seed of the old kind.
        Check(Shapes.Daily(HardBoards.From.AddDays(-1), ShapesLevel.Hard) is { Columns: 7, Rings.Count: 0 } && Shapes.Generate("0123456789abcdef", ShapesLevel.Hard) is { Columns: 7, Rings.Count: 0 },
            "Hard boards from before changed");
        var made = Shapes.NewSeed(ShapesLevel.Hard);
        Check(made.Length == 16 && made.All(char.IsAsciiHexDigitLower) && Shapes.Generate(made, ShapesLevel.Hard).Rings.Count > 0, "A new hard board has rings");
        Check(Shapes.NewSeed(ShapesLevel.Easy).Length == 16 && Shapes.Generate("1101456789abcdef", ShapesLevel.Medium).Rings.Count == 0, "Only hard boards have rings");
        checks += Levels();

        var seen = new HashSet<string>();
        var print = 17L;
        for (var i = 0; i < 160; i++)
        {
            var seed = i < 120 ? Shapes.DailySeed(HardBoards.From.AddDays(i), "hard") : "1101-check-" + i;
            // The large boards of before, whatever day the smaller hard ones start on.
            var puzzle = ShapesHard.Board(seed);
            Check(puzzle is { Rows: 7, Columns: 8, Pieces.Count: 11, Rings.Count: 2 or 3 }, "Size of " + seed);
            Check(puzzle.Pieces.Sum(p => p.Cells.Count) + puzzle.Blocked.Count + puzzle.Rings.Count == 56 && puzzle.Blocked.Concat(puzzle.Rings).Distinct().Count() == puzzle.Blocked.Count + puzzle.Rings.Count,
                "Pieces cover all but barriers and rings on " + seed);
            Check(puzzle.Pieces.All(p => Connected(p.Cells)) && puzzle.Pieces.Select(p => Shapes.Canonical(p.Cells)).Distinct().Count() == 11, "Every piece has its own shape on " + seed);
            Check(puzzle.Pieces.All(p => p.Dot is not { } dot || p.Cells.Contains(dot)), "A dot sits on its piece on " + seed);
            var ways = ShapesSolver.Solutions(puzzle, 2);
            Check(ways.Count == 1, $"{seed} has {ways.Count} solutions");
            var filled = new ShapesGame(puzzle, true);
            for (var id = 0; id < 11; id++) Check(filled.Place(id, ways[0][id], 1000 * (id + 1)), "The solution fits on " + seed);
            Check(filled.Solved && puzzle.Rings.All(ring => filled.Dots(ring).Count == 2), "Two dots fill every ring on " + seed);
            if (i >= 120) continue;
            var board = string.Join(" ", puzzle.Pieces.Select(p => string.Concat(p.Cells) + p.Dot)) + string.Concat(puzzle.Blocked) + string.Concat(puzzle.Rings);
            Check(seen.Add(board), seed + " was there before");
            foreach (var letter in board) print = unchecked(print * 31 + letter);
        }
        // The family's daily boards, pinned: Data/shapes-hard.txt keeps its first thousand lines in this order.
        Check(print == HardPrint, "The daily hard boards changed: " + print);

        // Rings: no piece goes on one, a turn keeps the dot on its square, and all pieces down with a ring empty is not solved.
        var puzzled = Shapes.Daily(HardBoards.From, ShapesLevel.Hard);
        var game = new ShapesGame(puzzled, true);
        for (var id = 0; id < 11; id++)
            for (var row = 0; row < 7; row++)
                for (var column = 0; column < 8; column++)
                    if (game.Place(id, row, column)) { Check(!game.CellsOf(id, game[id]).Any(puzzled.Rings.Contains), "A piece covers a ring"); game.Remove(id); }
        var dotted = puzzled.Pieces.First(p => p.Dot is not null);
        for (var o = 0; o < 8; o++) Check(dotted.Oriented(o).Contains(dotted.DotAt(o)!.Value), "The dot leaves its piece in orientation " + o);
        // Without its dots the board can be covered in other ways, and those leave a ring empty.
        var plain = puzzled with { Pieces = [.. puzzled.Pieces.Select(p => p with { Dot = null })], Blocked = [.. puzzled.Blocked, .. puzzled.Rings], Rings = [] };
        var only = ShapesSolver.Solve(puzzled)!;
        var empty = 0;
        foreach (var way in ShapesSolver.Solutions(plain, 9))
        {
            for (var id = 0; id < 11; id++) game.Remove(id);
            for (var id = 0; id < 11; id++) Check(game.Place(id, way[id]), "Another way to cover the board fits");
            Check(game.Full && game.Solved == puzzled.Rings.All(ring => game.Dots(ring).Count > 1), "A board is solved only with every ring filled");
            if (!game.Solved) { empty++; break; }
        }
        Check(empty > 0, "Another way to cover the board leaves a ring empty");
        Check(ShapesGame.Restore(game.Save()) is { Full: true, Solved: false }, "A full board that is not solved is kept");

        // Solved, saved, sent and looked back at: the ring fills when the second dot goes down.
        var solved = new ShapesGame(puzzled, true) { ActiveMs = 11000 };
        for (var id = 0; id < 11; id++) solved.Place(id, only[id], 1000 * (id + 1));
        var sent = solved.Result(DateTimeOffset.UnixEpoch);
        var received = ShapesResult.From(new(sent.Id, sent.Kind, sent.At, System.Text.Json.JsonDocument.Parse(sent.DataJson).RootElement, "june"))!;
        Check(ShapesGame.FromResult(received) is { Solved: true } rebuilt && rebuilt.Steps.SequenceEqual(solved.Steps), "A hard result rebuilds the board");
        var first = puzzled.Rings[0];
        var counts = Enumerable.Range(0, 12).Select(step => solved.Dots(first, step).Count).ToList();
        Check(counts[0] == 0 && counts[^1] == 2 && counts.SequenceEqual(counts.Order()), "Dots come one after the other");
        return checks;
    }

    // Four levels since 2027: the large boards are impossible, and hard has nine pieces, one or two rings and one solution.
    private static int Levels()
    {
        var checks = 0;
        void Check(bool value, string message) { if (!value) throw new Exception(message); checks++; }
        var last = HardBoards.Levels.AddDays(-1);
        Check(Shapes.Daily(last, ShapesLevel.Hard) is { Columns: 8, Pieces.Count: 11 } && Shapes.Generate("1101456789abcdef", ShapesLevel.Hard).Pieces.Count == 11, "Hard boards of December changed");
        Check(ShapesHard.AllSevens.Count == 2000 && ShapesHard.AllSevens.Distinct().Count() == 2000 && ShapesHard.AllEights.Count > 1600 && ShapesHard.AllEights.Distinct().Count() == ShapesHard.AllEights.Count, "The lists of boards with numbers");
        // A number counts different pieces, and the board is solved only with every number right.
        foreach (var (level, line, columns) in ShapesHard.AllSevens.Take(150).Select(line => (ShapesLevel.Hard, line, 7)).Concat(ShapesHard.AllEights.Take(150).Select(line => (ShapesLevel.Impossible, line, 8))))
        {
            var made = ShapesHard.Board("list", level, line, columns, 1);
            var way = ShapesSolver.Solutions(made, 2).Single();
            var any = ShapesSolver.Solutions(made with { Numbers = new Dictionary<Square, int>() }, 5);
            Check(any.Count > 1 && made.Numbers.Count > 1 && made.Numbers.Keys.All(made.Blocked.Contains), "A board needs its numbers: " + line);
            foreach (var other in any.Append(way))
            {
                var game = new ShapesGame(made, false);
                for (var piece = 0; piece < other.Length; piece++) game.Place(piece, other[piece]);
                Check(game.Full && game.Solved == game.CellsOf(0, game[0]).ToHashSet().SetEquals(game.CellsOf(0, way[0])) || game.Full && !game.Solved, "Numbers decide: " + line);
                if (ReferenceEquals(other, way)) Check(game.Solved, "The solution has every number right: " + line);
            }
        }
        var seen = Enumerable.Range(0, 1000).Select(i => Shapes.DailySeed(HardBoards.From.AddDays(i), "hard")).Take(6).Select(seed => Look(Shapes.FromSeed(seed, ShapesLevel.Hard))).ToHashSet();
        for (var i = 0; i < 160; i++)
        {
            var hard = Shapes.FromSeed(i < 120 ? Shapes.DailySeed(HardBoards.Levels.AddDays(i), "hard") : Shapes.NewSeed(ShapesLevel.Hard), ShapesLevel.Hard);
            Check(hard is { Rows: 7, Columns: 7, Pieces.Count: 9, Rings.Count: 1, Numbers.Count: 2 or 3, Level: ShapesLevel.Hard } && hard.Blocked.Count > 0, "Size of " + hard.Seed);
            Check(ShapesSolver.Solutions(hard, 2).Count == 1, hard.Seed + " has one solution");
            Check(i >= 120 || seen.Add(Look(hard)), hard.Seed + " was there before");
            var impossible = Shapes.FromSeed(i < 120 ? Shapes.DailySeed(new DateOnly(2026, 12, 29).AddDays(i), "impossible") : Shapes.NewSeed(ShapesLevel.Impossible), ShapesLevel.Impossible);
            Check(impossible is { Rows: 7, Columns: 8, Pieces.Count: 11, Rings.Count: 1 or 2, Numbers.Count: >= 2, Level: ShapesLevel.Impossible }, "Size of " + impossible.Seed);
            Check(i >= 120 || seen.Add(Look(impossible)), impossible.Seed + " was there before");
        }
        // A result on one of the large boards counts as impossible, whatever it was called when it was played.
        var stats = ShapesStatistics.From([new("daily-2026-12-27-hard", ShapesLevel.Hard, true, 900_000, 20, 5, DateTimeOffset.UtcNow), new("daily-2026-12-20-hard", ShapesLevel.Hard, true, 200_000, 20, 5, DateTimeOffset.UtcNow)], last);
        Check(stats.Levels.Single(level => level.Level == ShapesLevel.Impossible) is { Solved: 1, BestMs: 900_000 } && stats.Levels.Single(level => level.Level == ShapesLevel.Hard) is { Solved: 1, BestMs: 200_000 }, "Statistics of the large boards");
        return checks;

        static string Look(ShapesPuzzle puzzle) => string.Join(" ", puzzle.Pieces.Select(piece => Shapes.Canonical(piece.Cells)).Order()) + string.Concat(puzzle.Rings) + string.Concat(puzzle.Blocked);
    }

    private const long HardPrint = 4125660504669838907;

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
