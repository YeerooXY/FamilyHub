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
            Check(level == ToppleLevel.Hard ? bridges is > 20 and < 60 : bridges == 0, $"{level}: {bridges} boards with a bridge");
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

    const long Fingerprint = -2672083034220523033;
}
