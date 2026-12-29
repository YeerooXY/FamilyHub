using FamilyHub.Client.Core;

static class ToppleChecks
{
    public static int Run()
    {
        var checks = 0;
        void Check(bool condition, string message) { if (!condition) throw new Exception("Topple: " + message); checks++; }

        // Tipping there and back ends where it began, in every direction and from every way the block lies.
        foreach (var lie in Enum.GetValues<ToppleLie>())
            foreach (var move in Topple.Moves)
            {
                var at = new ToppleState(5, 5, lie);
                Check(at.Tip(move).Tip((ToppleMove)(((int)move + 2) % 4)) == at, $"{lie} {move} and back");
                Check(at.Tip(move).Tiles.All(tile => !at.Tiles.Contains(tile)), $"{lie} {move} leaves its tiles");
            }

        // Weak tiles hold a lying block and break under an upright one; the switch lowers the bridge and raises it again.
        var board = new ToppleBoard("made-up", ToppleLevel.Hard, ["###o.", "#~##.", "##=X#"], new(0, 0, ToppleLie.Upright), 0);
        Check(board.After(new(0, 1, ToppleLie.Down), ToppleMove.Right) is { Row: 0, Column: 2 }, "A lying block crosses a weak tile's neighbours");
        Check(board.After(new(1, 2, ToppleLie.Across), ToppleMove.Left) is null, "A weak tile held an upright block");
        Check(board.After(new(1, 0, ToppleLie.Across), ToppleMove.Up) is { Lie: ToppleLie.Across }, "A lying block on a weak tile");
        Check(board.After(new(0, 2, ToppleLie.Upright), ToppleMove.Down) is null, "The raised bridge held the block");
        Check(board.After(new(0, 0, ToppleLie.Upright), ToppleMove.Up) is null && board.After(new(0, 0, ToppleLie.Upright), ToppleMove.Left) is null, "Nothing holds the block past the edge");
        var pressed = board.After(new(0, 1, ToppleLie.Upright), ToppleMove.Right);
        Check(pressed is { Bridge: true }, "The switch lowers the bridge");
        Check(board.After(new ToppleState(0, 1, ToppleLie.Upright, true), ToppleMove.Right) is { Bridge: false }, "The switch raises the bridge again");
        Check(board.After(new ToppleState(0, 2, ToppleLie.Upright, true), ToppleMove.Down) is { Lie: ToppleLie.Down }, "The lowered bridge holds the block");

        // Every board: the same from the same seed, solvable in exactly its fewest moves, with the level's parts.
        foreach (var level in Enum.GetValues<ToppleLevel>())
        {
            var bridges = 0;
            for (var i = 0; i < 60; i++)
            {
                var made = Topple.Generate("board-" + i, level);
                var again = Topple.Generate("board-" + i, level);
                Check(made.Floor.SequenceEqual(again.Floor) && made.Start == again.Start && made.Best == again.Best, "The same seed gave another board");
                Check(Topple.Solve(made, made.Start)?.Count == made.Best, $"{level} {i} is not solved in {made.Best}");
                Check(made.Floor.Sum(row => row.Count(tile => tile == 'X')) == 1 && made.At(new(made.Start.Row, made.Start.Column)) == '#', "One hole, and a floor tile to start on");
                Check(level != ToppleLevel.Easy || !made.Floor.Any(row => row.Any(tile => "~o=".Contains(tile))), "Easy boards have only floor");
                if (made.HasBridge) bridges++;
            }
            Check(level >= ToppleLevel.Hard ? bridges is > 20 and < 60 : bridges == 0, $"{level}: {bridges} boards with a bridge");
        }
        // A year of family boards; the numbers pin them, so phones and computers (and later versions) agree.
        var print = 17L;
        for (var day = new DateOnly(2026, 12, 21); day < new DateOnly(2027, 12, 21); day = day.AddDays(1))
        {
            var daily = Topple.Daily(day);
            Check(daily.Level == Topple.DailyLevel(day), "The weekday decides the level");
            foreach (var letter in string.Concat(daily.Floor) + daily.Start.Row + daily.Start.Column) print = unchecked(print * 31 + letter);
        }
        Check(print == Fingerprint, "The family's boards changed; raise Topple.Version and pin " + print);

        checks += Hard() + Falling();

        // A game: falls count and put the block back, saving and restoring keeps every move, a solve can be bettered.
        var first = Topple.Daily(new(2026, 12, 21));
        var best = Topple.Solve(first, first.Start)!;
        var game = new ToppleGame(first, true) { ActiveMs = 5000 };
        var fall = Topple.Moves.Cast<ToppleMove?>().FirstOrDefault(move => first.After(first.Start, move!.Value) is null);
        if (fall is { } over) Check(game.Tip(over) is { Fell: true } && game.At == first.Start && game.Moves == 1, "A fall is a move and puts the block back");
        foreach (var move in best.Take(3)) game.Tip(move);
        var restored = ToppleGame.Restore(game.Save());
        Check(restored is not null && restored.At == game.At && restored.Path == game.Path && restored.ActiveMs == 5000, "A saved game came back different");
        foreach (var move in best.Skip(3)) game.Tip(move);
        Check(game.Solved && game.Tip(ToppleMove.Up) is null, "The hole ends the game");
        var result = game.Result(DateTimeOffset.UnixEpoch);
        var pending = result.Pending();
        var read = ToppleResult.From(new(pending.Id, pending.Kind, pending.At, System.Text.Json.JsonSerializer.Deserialize<System.Text.Json.JsonElement>(pending.DataJson)));
        Check(read is not null && read.Path == result.Path && ToppleGame.FromResult(read, first) is { Solved: true }, "A result does not replay");
        Check(ToppleGame.FromResult(read! with { Path = "UUUU" }, first) is null, "Moves that do not solve the board were taken");
        game.StartOver();
        Check(game is { Retry: true, Moves: 0, ActiveMs: 0, Solved: false } && ToppleGame.Restore(game.Save())!.Retry, "Trying again starts from zero");
        foreach (var move in best) game.Tip(move);
        Check(game.Moves == first.Best && (fall is null || game.Result(DateTimeOffset.UnixEpoch).Beats(result)), "Fewer moves win");
        Check(ToppleGame.Restore(game.Save() with { Version = Topple.Version + 1 }) is null && ToppleGame.Restore(game.Save() with { Path = "?" }) is null, "A save from another generator was used");

        var today = new DateOnly(2026, 12, 23);
        ToppleResult Day(int d, int moves) => new("daily-2026-12-" + d, ToppleLevel.Easy, true, 1000 * d, 4, new string('U', moves), DateTimeOffset.UnixEpoch);
        var stats = ToppleStatistics.From([Day(18, 4), Day(19, 5), Day(21, 4), Day(22, 9)], today);
        Check(stats is { Solved: 4, Fewest: 2, CurrentStreak: 2, LongestStreak: 2 } && stats.Levels[0].BestMs == 18000, "Statistics");
        return checks;
    }

    // Hard boards since 26 Dec 2026: at least forty moves, and a pair of lifts on the way.
    static int Hard()
    {
        var checks = 0;
        void Check(bool condition, string message) { if (!condition) throw new Exception("Topple: " + message); checks++; }

        // A block that comes to stand on a lift comes out of the other one; one that lies on it stays.
        var board = new ToppleBoard("lifts", ToppleLevel.Hard, ["##O#.", "....#", "##.O#", "....#"], new(0, 0, ToppleLie.Upright), 0);
        Check(board.After(new(0, 0, ToppleLie.Across), ToppleMove.Right) is { Row: 2, Column: 3, Lie: ToppleLie.Upright }, "The first lift leads to the second");
        Check(board.After(new(0, 0, ToppleLie.Upright), ToppleMove.Right) is { Row: 0, Column: 1, Lie: ToppleLie.Across }, "A lying block rode a lift");
        Check(new ToppleBoard("back", ToppleLevel.Hard, ["O.....", "...##O"], new(1, 3, ToppleLie.Across), 0).After(new(1, 3, ToppleLie.Across), ToppleMove.Right) is { Row: 0, Column: 0 }, "The second lift leads to the first");

        Check(!Topple.Daily(HardBoards.From.AddDays(-1), ToppleLevel.Hard).Floor.Any(row => row.Contains('O')) && !Topple.Generate("0123456789abcdef", ToppleLevel.Hard).Floor.Any(row => row.Contains('O')),
            "Hard boards from before changed");
        Check(Topple.Generate("1101456789abcdef", ToppleLevel.Hard).Best >= 40 && Topple.Daily(HardBoards.Levels.AddDays(-1), ToppleLevel.Hard).Best >= 40 && Topple.Generate("1101456789abcdef", ToppleLevel.Medium).Best < 40, "Only hard boards are long");

        // Four levels since 2027: those boards are impossible, and hard lies between them and medium.
        for (var i = 0; i < 60; i++)
        {
            var hard = i < 40 ? Topple.Daily(HardBoards.Levels.AddDays(i), ToppleLevel.Hard) : Topple.Generate(Topple.NewSeed(ToppleLevel.Hard), ToppleLevel.Hard);
            Check(hard is { Best: >= 28 and <= 35, Level: ToppleLevel.Hard } && Topple.Solve(hard, hard.Start)!.Count == hard.Best, $"{hard.Seed} takes {hard.Best} moves");
            var impossible = i < 40 ? Topple.Daily(HardBoards.From.AddDays(i), ToppleLevel.Impossible) : Topple.Generate(Topple.NewSeed(ToppleLevel.Impossible), ToppleLevel.Impossible);
            Check(impossible is { Best: >= 40, Level: ToppleLevel.Impossible }, $"{impossible.Seed} takes {impossible.Best} moves");
        }

        var print = 17L;
        var bridges = 0;
        for (var i = 0; i < 160; i++)
        {
            var made = i < 120 ? ToppleHard.Build(Shapes.DailySeed(HardBoards.From.AddDays(i), "hard")) : Topple.Generate("1101-check-" + i, ToppleLevel.Hard);
            var way = Topple.Solve(made, made.Start)!;
            Check(made.Best >= 40 && way.Count == made.Best, $"{made.Seed} takes {way.Count} moves, not {made.Best}");
            var lifts = Enumerable.Range(0, made.Floor.Count).SelectMany(row => Enumerable.Range(0, made.Floor[row].Length).Where(column => made.Floor[row][column] == 'O').Select(column => (row, column))).ToList();
            Check(lifts.Count == 2 && Math.Abs(lifts[0].row - lifts[1].row) + Math.Abs(lifts[0].column - lifts[1].column) >= 4, "Two lifts, apart, on " + made.Seed);
            var (at, rides) = (made.Start, 0);
            foreach (var move in way)
            {
                var landing = at.Tip(move);
                at = made.After(at, move)!.Value;
                if ((at.Row, at.Column) != (landing.Row, landing.Column)) rides++;
            }
            Check(rides > 0, "The shortest way takes no lift on " + made.Seed);
            if (made.HasBridge) bridges++;
            if (i < 120) foreach (var letter in string.Concat(made.Floor) + made.Start.Row + made.Start.Column) print = unchecked(print * 31 + letter);
        }
        Check(bridges is > 60 and < 150, bridges + " boards with a bridge");
        Check(print == HardPrint, "The family's hard boards changed; pin " + print);
        return checks;
    }

    // Tiles that fall once the block has left them, on hard and impossible boards since the four levels.
    static int Falling()
    {
        var checks = 0;
        void Check(bool condition, string message) { if (!condition) throw new Exception("Topple: " + message); checks++; }

        var board = new ToppleBoard("falling", ToppleLevel.Hard, ["##v##", "#v###", "####X"], new(0, 0, ToppleLie.Upright), 0);
        var on = board.After(board.Start, ToppleMove.Right)!.Value;
        Check(on is { Row: 0, Column: 1, Lie: ToppleLie.Across, Gone: 0 }, "A falling tile holds a lying block");
        var off = board.After(on, ToppleMove.Right)!.Value;
        Check(off is { Column: 3, Lie: ToppleLie.Upright, Gone: 1 } && board.HasFallen(off, new(0, 2)) && !board.HasFallen(off, new(1, 1)), "The tile falls once the block has left it");
        Check(board.After(off, ToppleMove.Left) is null, "A fallen tile held the block");
        Check(board.After(board.After(new(1, 2, ToppleLie.Across), ToppleMove.Left)!.Value, ToppleMove.Right) is { Gone: 2 }, "A falling tile holds a standing block, and each has its own mark");
        var game = new ToppleGame(board, false);
        foreach (var move in new[] { ToppleMove.Right, ToppleMove.Right, ToppleMove.Left }) game.Tip(move);
        Check(game.Steps[^1].Fell && game.At == off, "After a fall the tile stays away");
        game.StartOver();
        Check(game.At.Gone == 0, "A new start brings the tiles back");

        foreach (var level in new[] { ToppleLevel.Hard, ToppleLevel.Impossible })
        {
            var all = ToppleHard.All(level);
            Check(all.Count == 2000 && all.Distinct().Count() == 2000, "The list of " + level);
            for (var i = 0; i < all.Count; i += i < 400 ? 1 : 16)
            {
                var made = ToppleHard.Read("list", level, all[i], i % 4);
                Check(Topple.Solve(made, made.Start)?.Count == made.Best && (level == ToppleLevel.Hard ? made.Best is >= 28 and <= 35 : made.Best >= 40), $"{level} {i} takes {made.Best}");
                var lasting = Topple.Solve(made with { Floor = [.. made.Floor.Select(row => row.Replace('v', '#'))] }, made.Start)!.Count;
                Check(ToppleHard.Fallen(made) >= 2, $"{level} {i} goes around its falling tiles");
                Check(lasting <= made.Best - 6, $"{level} {i} needs no falling tile");
            }
        }
        return checks;
    }

    const long HardPrint = 7364574763883932040;
    const long Fingerprint = -2672083034220523033;
}
