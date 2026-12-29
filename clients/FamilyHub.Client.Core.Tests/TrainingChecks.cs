using System.Numerics;
using FamilyHub.Client.Core;

// Every lesson board really needs the strategy it teaches, worked out here apart from the code that shows it.
static class TrainingChecks
{
    static int checks;
    static void Check(bool condition, string message) { if (!condition) throw new Exception("Training: " + message); checks++; }

    public static int Run()
    {
        foreach (var game in new[] { "sudoku", "topple", "shapes" })
        {
            var strategies = GameTraining.For(game);
            Check(strategies.GroupBy(strategy => strategy.Level).Select(level => (level.Key, level.Count())).SequenceEqual(game == "topple" ? [(0, 2), (1, 4), (2, 4), (3, 2), (4, 3)] : [(0, 2), (1, 2), (2, 2), (3, 2), (4, 3)]), $"{game} goes from newbie to expert");
            Check(strategies.Select(strategy => strategy.Id).Distinct().Count() == strategies.Count, $"{game} names each strategy once");
            Check(strategies.All(strategy => strategy.Boards.Distinct().Count() == 4), $"{game} has four different boards a strategy");
        }
        Check(GameTraining.For("wordle").Count == 0 && GameTraining.For("word-families").Count == 0, "Word games have no training");
        Check(GameTraining.Next("sudoku", new HashSet<string>())?.Id == "last-number" && GameTraining.Next("sudoku", new HashSet<string> { "last-number" })?.Id == "only-place", "The next strategy");
        Check(GameTraining.Learned("topple", "lifts", DateTimeOffset.UnixEpoch).Id == GameTraining.Learned("topple", "lifts", DateTimeOffset.UtcNow).Id, "A strategy is one entry however often it is learned");
        Check(GameTraining.Learned("topple", "lifts", DateTimeOffset.UnixEpoch).Id != GameTraining.Learned("shapes", "lifts", DateTimeOffset.UnixEpoch).Id, "Games keep their own strategies");
        foreach (var strategy in SudokuTraining.Strategies) for (var board = 0; board < 4; board++) SudokuBoard(SudokuTraining.Lesson(strategy, board), $"sudoku {strategy.Id} {board + 1}");
        foreach (var strategy in ToppleTraining.Strategies) for (var board = 0; board < 4; board++) ToppleBoardIsSound(strategy, board);
        foreach (var strategy in ShapesTraining.Strategies) for (var board = 0; board < 4; board++) ShapesBoard(strategy, board);
        return checks;
    }

    static int Count(int mask) => BitOperations.PopCount((uint)mask);

    static void SudokuBoard(SudokuLesson lesson, string name)
    {
        var grid = lesson.Givens.Select(digit => digit - '0').ToArray();
        Check(!Sudoku.Conflicts(lesson.Givens).Any(wrong => wrong) && Sudoku.CountSolutions([.. grid], 1) == 1, name + " can be solved");
        // No answer or crossed-out number goes against any solution: with it the other way round the grid has none.
        bool Possible(int cell, int digit) { var tried = (int[])grid.Clone(); tried[cell] = digit; return Sudoku.CountSolutions(tried, 1) == 1; }
        foreach (var (cell, digit) in lesson.Gone) Check(!Possible(cell, digit), $"{name}: {digit} is impossible in square {cell}");
        var house = Enumerable.Range(0, 81).Where(cell => SudokuLesson.InHouse(cell, lesson.House)).ToList();
        var empty = house.Where(cell => grid[cell] == 0).ToList();
        var can = empty.Where(cell => (lesson.Marks(cell) & 1 << lesson.Digits[0]) != 0).ToList();
        Check(lesson.Cells.All(cell => grid[cell] == 0), name + " asks about empty squares");
        Check(lesson.Chains.Count > 0 || lesson.Because.All(cell => lesson.Cells.Contains(cell) || grid[cell] != 0), name + " shows filled squares as the reason");
        switch (lesson.Strategy)
        {
            case "last-number": Check(empty.SequenceEqual(lesson.Cells) && lesson.Marks(empty[0]) == 1 << lesson.Digits[0], name); break;
            case "only-place": Check(can.SequenceEqual(lesson.Cells) && lesson.Because.All(cell => grid[cell] == lesson.Digits[0]), name); break;
            case "only-number": case "notes": Check(lesson.Marks(lesson.Cells[0]) == lesson.Digits.Aggregate(0, (mask, digit) => mask | 1 << digit), name); break;
            case "locked": Check(can.SequenceEqual(lesson.Cells.Order()) && lesson.Gone.Count > 0, name); break;
            case "pairs": case "triples":
                Check(lesson.Cells.Count == lesson.Digits.Count && Groups(empty, lesson.Digits.Count).Count(group => Count(group.Aggregate(0, (mask, cell) => mask | lesson.Marks(cell))) == lesson.Digits.Count) == 1 && lesson.Gone.Count > 0, name);
                break;
            case "hidden-pairs": Check(lesson.Digits.All(digit => empty.Where(cell => (lesson.Marks(cell) & 1 << digit) != 0).SequenceEqual(lesson.Cells.Order())) && lesson.Gone.Count > 0, name); break;
            case "x-wing":
                WalkIsTrue(lesson, 5, name);
                Check(lesson.Cells.Count == 4 && lesson.Cells.Select(cell => cell / 9).Distinct().Count() == 2 && lesson.Cells.Select(cell => cell % 9).Distinct().Count() == 2 && lesson.Gone.Count > 0, name);
                var lines = lesson.Cells.Select(cell => lesson.House == 0 ? cell / 9 : 9 + cell % 9).Distinct();
                Check(lines.All(line => Enumerable.Range(0, 81).Count(cell => SudokuLesson.InHouse(cell, line) && lesson.Notes(cell) != 0) == 2), name + " has two places in each line");
                break;
            case "forcing-chain":
                Check(lesson.Walk.Count <= 8 && lesson.Chains.Count == 2 && lesson.Chains[0][0].Cell == lesson.Chains[1][0].Cell && lesson.Marks(lesson.Chains[0][0].Cell) == (1 << lesson.Chains[0][0].Digit | 1 << lesson.Chains[1][0].Digit), name + " starts with both numbers");
                foreach (var chain in lesson.Chains)
                {
                    Check(chain[^1] == (lesson.Cells[0], lesson.Digits[0]), name + " ends in the answer");
                    for (var at = 1; at < chain.Count; at++)
                        Check(Sudoku.ArePeers(chain[at - 1].Cell, chain[at].Cell) && lesson.Marks(chain[at].Cell) == (1 << chain[at - 1].Digit | 1 << chain[at].Digit), name + " follows from the square before");
                }
                break;
            case "y-wing":
                WalkIsTrue(lesson, 4, name);
                Check(lesson.Cells.Count == 3 && lesson.Cells.All(cell => Count(lesson.Marks(cell)) == 2) && Count(lesson.Cells.Aggregate(0, (mask, cell) => mask | lesson.Marks(cell))) == 3
                    && Sudoku.ArePeers(lesson.Cells[0], lesson.Cells[1]) && Sudoku.ArePeers(lesson.Cells[0], lesson.Cells[2]) && lesson.Gone.Count > 0, name);
                break;
            default: Check(false, name + " is unknown"); break;
        }
    }

    // Both cases of the explanation hold: what is written follows from the notes, and either way the crossed numbers are gone.
    static void WalkIsTrue(SudokuLesson lesson, int steps, string name)
    {
        Check(lesson.Walk.Count == steps && lesson.Walk[^1].Out.SequenceEqual(lesson.Gone), name + " ends with what is ruled out");
        var cases = lesson.Walk.Where(step => step.Written.Count == 2).ToList();
        Check(cases.Count == 2 && cases.All(step => step.Written.All(put => (lesson.Marks(put.Key) & 1 << put.Value) != 0)), name + " writes only numbers that fit");
        Check(cases.All(step => lesson.Gone.All(gone => step.Written.Any(put => put.Value == gone.Digit && Sudoku.ArePeers(put.Key, gone.Cell)))), name + " rules the same squares out in both cases");
    }

    static IEnumerable<int[]> Groups(List<int> cells, int size) => size == 0 ? [[]]
        : cells.SelectMany((cell, at) => Groups(cells[(at + 1)..], size - 1).Select(rest => rest.Prepend(cell).ToArray()));

    static void ToppleBoardIsSound(TrainingStrategy strategy, int number)
    {
        var name = $"topple {strategy.Id} {number + 1}";
        var board = ToppleTraining.Lesson(strategy, number);
        Check(board.Floor.All(row => row.Length == board.Columns) && board.Rows <= 7 && board.Columns <= 7, name + " fits a phone");
        var way = Topple.Solve(board, board.Start)!;
        Check(way.Count == board.Best && board.Best > 1, name + " can be solved");
        var states = new List<ToppleState> { board.Start };
        foreach (var move in way) states.Add(board.After(states[^1], move)!.Value);
        var sideways = way.Where((move, at) => states[at].Lie == ToppleLie.Across && move is ToppleMove.Up or ToppleMove.Down && states[at].Lie == ToppleLie.Across
            || states[at].Lie == ToppleLie.Down && move is ToppleMove.Left or ToppleMove.Right).Count();
        bool Needs(char kind) => Topple.Solve(board with { Floor = [.. board.Floor.Select(row => row.Replace(kind, '.'))] }, board.Start) is null;
        // From one standing place to the next: how far aside, how far along and in how many moves.
        List<(int Aside, int Far, int Moves)> Legs()
        {
            var stands = Enumerable.Range(0, states.Count).Where(at => states[at].Lie == ToppleLie.Upright).ToList();
            return [.. stands.Zip(stands.Skip(1), (from, to) => (Down: Math.Abs(states[to].Row - states[from].Row), Across: Math.Abs(states[to].Column - states[from].Column), Moves: to - from))
                .Select(leg => (Math.Min(leg.Down, leg.Across), Math.Max(leg.Down, leg.Across), leg.Moves))];
        }
        int Tiles() => board.Floor.Sum(row => row.Count(kind => kind != '.'));
        Check(strategy.Id switch
        {
            "stand-lie" => sideways == 0,
            // The rule names the moves and the tiles of the pattern, and the first board has exactly those.
            "thirds" => sideways == 0 && Legs().All(leg => leg is (0, 3, 2)),
            "one-forward" => Legs().Contains((0, 1, 3)) && (number > 0 || Tiles() == 6),
            "two-forward" => Legs().Contains((0, 2, 4)) && (number > 0 || Tiles() == 8),
            "lanes" => Legs().Contains((1, 3, 3)) && (number > 0 || Tiles() == 6),
            "diagonal" => Enumerable.Range(0, way.Count - 5).Any(at => states[at].Lie == ToppleLie.Upright && states[at + 6].Lie == ToppleLie.Upright && Math.Abs(states[at + 6].Row - states[at].Row) == 1 && Math.Abs(states[at + 6].Column - states[at].Column) == 1) && (number > 0 || Tiles() == 8),
            "turn" => Legs().All(leg => leg is (0, 3, 2)) && way.Distinct().Count() > 1,
            "plan" => Legs().Where(leg => leg.Far < 3 || leg.Aside > 0).Distinct().Count() > 1 && board.Best >= 8,
            "sideways" => sideways > 1,
            "weak" => Needs('~'),
            "bridge" => Needs('=') && Needs('o'),
            "lifts" => Needs('O'),
            "falling" => Needs('v') && Topple.Solve(board with { Floor = [.. board.Floor.Select(row => row.Replace('v', '#'))] }, board.Start)!.Count < board.Best,
            "detour" => way.Distinct().Count() == 4,
            "back" => way.Distinct().Count() > 1,
            _ => false
        }, name + " needs its strategy");
    }

    static void ShapesBoard(TrainingStrategy strategy, int number)
    {
        var name = $"shapes {strategy.Id} {number + 1}";
        var lesson = ShapesTraining.Lesson(strategy, number);
        var puzzle = lesson.Puzzle;
        Check(puzzle.Pieces.Select(piece => piece.Id).SequenceEqual(Enumerable.Range(0, puzzle.Pieces.Count)), name + " numbers its pieces");
        var game = new ShapesGame(puzzle, false);
        if (lesson.Wrong is { } wrong)
        {
            Check(game.Place(lesson.Key, wrong) && ShapesTraining.Show(lesson, game) is null, name + " starts with a piece that has to move");
            Check(puzzle.Pieces.All(piece => piece.Cells.Count == 5), name + " has pieces of five squares");
            game.Remove(lesson.Key);
        }
        else Check(strategy.Id != "gap", name + " starts with a piece in the way");
        // Following Show me from the empty board solves it, the strategy's piece first.
        for (var step = 0; step < puzzle.Pieces.Count; step++)
        {
            var next = ShapesTraining.Show(lesson, game);
            Check(next is not null && (step > 0 || next.Value.Piece == lesson.Key) && game.Place(next!.Value.Piece, next.Value.At), $"{name} shows step {step + 1}");
        }
        Check(game.Solved && ShapesTraining.Show(lesson, game) is null, name + " can be solved");
        var ways = ShapesSolver.Solutions(puzzle, 100);
        IEnumerable<Square> Cells(Placement[] way) => game.CellsOf(lesson.Key, way[lesson.Key]);
        bool OnEdge(IReadOnlyList<Square> cells) => cells.All(cell => cell.Row == 0) || cells.All(cell => cell.Row == puzzle.Rows - 1) || cells.All(cell => cell.Column == 0) || cells.All(cell => cell.Column == puzzle.Columns - 1);
        var free = Enumerable.Range(0, puzzle.Rows * puzzle.Columns).Select(at => new Square(at / puzzle.Columns, at % puzzle.Columns)).Except(puzzle.Blocked).ToList();
        Check(strategy.Id switch
        {
            "edge" => ways.All(way => OnEdge([.. Cells(way)])),
            "rings" => puzzle.Rings.Count == 1 && puzzle.Pieces.Count(piece => piece.Dot is not null) == 2,
            "numbers" => puzzle.Numbers.Values.Contains(1) && ways.Count == 1 && ShapesSolver.Solutions(puzzle with { Numbers = new Dictionary<Square, int>() }, 2).Count > 1,
            "barriers" or "passages" => puzzle.Blocked.Count > 2 && ways.Count == 1,
            "turn-flip" => ways.Count == 1 && ways[0][lesson.Key].Orientation >= 4,
            "colours" => puzzle.Pieces[lesson.Key].Cells.Count == 5 && Math.Abs(free.Count(cell => (cell.Row + cell.Column) % 2 == 0) * 2 - free.Count) >= 3,
            _ => true
        }, name + " needs its strategy");
    }
}
