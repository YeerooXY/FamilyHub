using System.Globalization;

namespace FamilyHub.Client.Core;

public enum ToppleLevel { Easy, Medium, Hard, Impossible }

public enum ToppleMove { Up, Right, Down, Left }

/// <summary>How the block lies: upright on one tile, or over two tiles, across (the second to the right) or down (the second below).</summary>
public enum ToppleLie { Upright, Across, Down }

/// <summary>Where the block is. Row and Column name its top-left tile. Bridge tells whether the bridge is down, and Gone
/// which falling tiles have fallen: one bit each, in reading order.</summary>
public readonly record struct ToppleState(int Row, int Column, ToppleLie Lie, bool Bridge = false, int Gone = 0)
{
    public IEnumerable<Square> Tiles
    {
        get
        {
            yield return new(Row, Column);
            if (Lie == ToppleLie.Across) yield return new(Row, Column + 1);
            if (Lie == ToppleLie.Down) yield return new(Row + 1, Column);
        }
    }

    /// <summary>The block tipped over one edge. The bridge is not looked at here.</summary>
    public ToppleState Tip(ToppleMove move) => (Lie, move) switch
    {
        (ToppleLie.Upright, ToppleMove.Up) => this with { Row = Row - 2, Lie = ToppleLie.Down },
        (ToppleLie.Upright, ToppleMove.Down) => this with { Row = Row + 1, Lie = ToppleLie.Down },
        (ToppleLie.Upright, ToppleMove.Left) => this with { Column = Column - 2, Lie = ToppleLie.Across },
        (ToppleLie.Upright, _) => this with { Column = Column + 1, Lie = ToppleLie.Across },
        (ToppleLie.Across, ToppleMove.Up) => this with { Row = Row - 1 },
        (ToppleLie.Across, ToppleMove.Down) => this with { Row = Row + 1 },
        (ToppleLie.Across, ToppleMove.Left) => this with { Column = Column - 1, Lie = ToppleLie.Upright },
        (ToppleLie.Across, _) => this with { Column = Column + 2, Lie = ToppleLie.Upright },
        (_, ToppleMove.Up) => this with { Row = Row - 1, Lie = ToppleLie.Upright },
        (_, ToppleMove.Down) => this with { Row = Row + 2, Lie = ToppleLie.Upright },
        (_, ToppleMove.Left) => this with { Column = Column - 1 },
        _ => this with { Column = Column + 1 }
    };
}

/// <summary>
/// A floor over nothing. '#' is floor, '~' a weak tile that breaks under the upright block, 'o' the switch that raises or lowers
/// the bridge, '=' the bridge, 'O' one of two lifts, 'v' a tile that falls once the block has left it, 'X' the hole and '.' nothing.
/// A block that comes to stand upright on a lift comes out of the other one. Best is the fewest moves that bring the block into the hole.
/// </summary>
public sealed record ToppleBoard(string Seed, ToppleLevel Level, IReadOnlyList<string> Floor, ToppleState Start, int Best)
{
    public int Rows => Floor.Count;
    public int Columns => Floor[0].Length;
    public char At(Square tile) => tile.Row < 0 || tile.Row >= Rows || tile.Column < 0 || tile.Column >= Columns ? '.' : Floor[tile.Row][tile.Column];
    public bool HasBridge => Floor.Any(row => row.Contains('='));

    /// <summary>The block after a move, or null when it falls.</summary>
    public ToppleState? After(ToppleState from, ToppleMove move)
    {
        var next = from.Tip(move);
        var pressed = false;
        foreach (var tile in next.Tiles)
        {
            var kind = At(tile);
            if (kind == '.' || kind == '=' && !next.Bridge || kind == '~' && next.Lie == ToppleLie.Upright || kind == 'v' && (from.Gone & Falling(tile)) != 0) return null;
            pressed |= kind == 'o';
        }
        foreach (var tile in from.Tiles) if (At(tile) == 'v') next = next with { Gone = next.Gone | Falling(tile) };
        if (next.Lie == ToppleLie.Upright && At(new(next.Row, next.Column)) == 'O') next = Lifted(next);
        return pressed ? next with { Bridge = !next.Bridge } : next;
    }

    /// <summary>Whether a falling tile there has fallen.</summary>
    public bool HasFallen(ToppleState at, Square tile) => At(tile) == 'v' && (at.Gone & Falling(tile)) != 0;

    // The bit of a falling tile in ToppleState.Gone.
    private int Falling(Square tile)
    {
        var bit = 1;
        for (var row = 0; row <= tile.Row; row++)
            for (var column = 0; column < (row == tile.Row ? tile.Column : Columns); column++)
                if (Floor[row][column] == 'v') bit <<= 1;
        return bit;
    }

    private ToppleState Lifted(ToppleState at)
    {
        for (var row = 0; row < Rows; row++)
            for (var column = 0; column < Columns; column++)
                if (Floor[row][column] == 'O' && (row != at.Row || column != at.Column)) return at with { Row = row, Column = column };
        return at;
    }

    public bool Solved(ToppleState at) => at.Lie == ToppleLie.Upright && At(new(at.Row, at.Column)) == 'X';
}

// Topple: tip a two-tile block over the floor until it stands upright in the hole. The same seed always gives the same board on
// every device, so the family shares one daily board, and every board knows its fewest moves.
public static class Topple
{
    public static readonly IReadOnlyList<ToppleMove> Moves = [ToppleMove.Up, ToppleMove.Right, ToppleMove.Down, ToppleMove.Left];

    /// <summary>Goes up whenever the generator builds different boards from the same seed.</summary>
    public const int Version = 1;

    static (int Rows, int Columns, int Fewest, int Most, int Gaps) Size(ToppleLevel level) => level switch
    {
        ToppleLevel.Easy => (7, 6, 7, 12, 10),
        ToppleLevel.Medium => (9, 7, 13, 21, 18),
        _ => (10, 8, 22, 40, 26)
    };

    // Monday and Tuesday are easy, Wednesday to Friday medium, the weekend hard (as in Sudoku and Shapes).
    public static ToppleLevel DailyLevel(DateOnly day) => day.DayOfWeek switch
    {
        DayOfWeek.Monday or DayOfWeek.Tuesday => ToppleLevel.Easy,
        DayOfWeek.Saturday or DayOfWeek.Sunday => ToppleLevel.Hard,
        _ => ToppleLevel.Medium
    };

    public static ToppleBoard Daily(DateOnly day) => Generate(Shapes.DailySeed(day), DailyLevel(day));

    /// <summary>Today's board at one level: every day has an easy, a medium and a hard one (owner, 21 Dec 2026).</summary>
    /// <summary>The day's board at the weekday's level, the one the screen opens first.</summary>
    public static ToppleBoard Featured(DateOnly day) => Daily(day, DailyLevel(day));

    public static ToppleBoard Daily(DateOnly day, ToppleLevel level) => Generate(Shapes.DailySeed(day, level.ToString()), level);

    /// <summary>The board a seed and level cut, daily or not.</summary>
    public static ToppleBoard FromSeed(string seed, ToppleLevel level) => Shapes.IsWeekdayDaily(seed, out var day) ? Daily(day) : Generate(seed, level);

    /// <summary>The fewest moves from a state into the hole, in order; null when there is no way.</summary>
    public static IReadOnlyList<ToppleMove>? Solve(ToppleBoard board, ToppleState from)
    {
        var came = new Dictionary<ToppleState, (ToppleState From, ToppleMove Move)>();
        var seen = new HashSet<ToppleState> { from };
        var queue = new Queue<ToppleState>([from]);
        while (queue.TryDequeue(out var at))
        {
            if (board.Solved(at))
            {
                var path = new List<ToppleMove>();
                while (at != from) { var step = came[at]; path.Add(step.Move); at = step.From; }
                path.Reverse();
                return path;
            }
            foreach (var move in Moves)
                if (board.After(at, move) is { } next && seen.Add(next)) { came[next] = (at, move); queue.Enqueue(next); }
        }
        return null;
    }

    /// <summary>A seed for a new board of one's own.</summary>
    public static string NewSeed(ToppleLevel level) => HardBoards.NewSeed(level == ToppleLevel.Hard);

    public static ToppleBoard Generate(string seed, ToppleLevel level)
    {
        if (level == ToppleLevel.Impossible || level == ToppleLevel.Hard && HardBoards.Between(seed)) return ToppleHard.Listed(seed, level);
        if (level == ToppleLevel.Hard && HardBoards.Has(seed)) return ToppleHard.Build(seed);
        var (rows, columns, fewest, most, gaps) = Size(level);
        var random = new SeededRandom(Shapes.StableHash("topple:" + Version + ":" + seed + ":" + level));
        for (var attempt = 0; attempt < 20000; attempt++)
        {
            var floor = new char[rows][];
            for (var r = 0; r < rows; r++) floor[r] = [.. Enumerable.Repeat('#', columns)];
            // Gaps grow from a few places, so the floor has bays and narrow parts, not single missing tiles everywhere.
            var missing = new List<Square>();
            for (var i = 0; i < gaps; i++)
            {
                var tile = i % 4 == 0 ? new Square(random.Next(rows), random.Next(columns)) : random.Pick(missing);
                if (i % 4 != 0) tile = random.Next(4) switch
                {
                    0 => tile with { Row = tile.Row - 1 }, 1 => tile with { Row = tile.Row + 1 },
                    2 => tile with { Column = tile.Column - 1 }, _ => tile with { Column = tile.Column + 1 }
                };
                if (tile.Row < 0 || tile.Row >= rows || tile.Column < 0 || tile.Column >= columns || floor[tile.Row][tile.Column] == '.') continue;
                floor[tile.Row][tile.Column] = '.';
                missing.Add(tile);
            }
            var weak = level switch { ToppleLevel.Easy => 0, ToppleLevel.Medium => 3 + random.Next(4), _ => 4 + random.Next(5) };
            for (var i = 0; i < weak; i++) Put(floor, random, '~');
            if (level == ToppleLevel.Hard && random.Next(3) > 0)
            {
                Put(floor, random, 'o');
                Put(floor, random, '='); Put(floor, random, '=');
            }
            var start = new ToppleState(random.Next(rows), random.Next(columns), ToppleLie.Upright);
            if (floor[start.Row][start.Column] != '#') continue;
            if (Place(seed, level, floor, start, fewest, most, random) is { } board) return board;
        }
        throw new InvalidOperationException("Could not build a board.");
    }

    static void Put(char[][] floor, SeededRandom random, char kind)
    {
        for (var tries = 0; tries < 50; tries++)
        {
            var (r, c) = (random.Next(floor.Length), random.Next(floor[0].Length));
            if (floor[r][c] != '#') continue;
            floor[r][c] = kind;
            return;
        }
    }

    // The hole goes where the block can stand upright after enough moves. Tiles the block can never touch are taken away.
    static ToppleBoard? Place(string seed, ToppleLevel level, char[][] floor, ToppleState start, int fewest, int most, SeededRandom random)
    {
        var open = new ToppleBoard(seed, level, Lines(floor), start, 0);
        var steps = Distances(open);
        var first = new Dictionary<Square, int>();
        foreach (var (state, count) in steps)
            if (state.Lie == ToppleLie.Upright && open.At(new(state.Row, state.Column)) == '#')
                first[new(state.Row, state.Column)] = Math.Min(count, first.GetValueOrDefault(new(state.Row, state.Column), int.MaxValue));
        var holes = new List<Square>();
        for (var r = 0; r < floor.Length; r++)
            for (var c = 0; c < floor[0].Length; c++)
                if (first.TryGetValue(new(r, c), out var count) && count >= fewest && count <= most) holes.Add(new(r, c));
        if (holes.Count == 0) return null;
        // The far end of the floor: of the possible holes, one that takes the most moves.
        var far = holes.Max(hole => first[hole]);
        var chosen = random.Pick(holes.Where(hole => first[hole] == far).ToList());
        floor[chosen.Row][chosen.Column] = 'X';
        var touched = steps.Keys.SelectMany(state => state.Tiles).ToHashSet();
        for (var r = 0; r < floor.Length; r++)
            for (var c = 0; c < floor[0].Length; c++)
                if (!touched.Contains(new(r, c))) floor[r][c] = '.';
        var board = new ToppleBoard(seed, level, Lines(floor), start, far);
        // A switch and bridge that the shortest way never needs would only confuse.
        if (board.HasBridge != board.Floor.Any(row => row.Contains('o'))) return null;
        if (Solve(board, start) is not { } path || path.Count != far) return null;
        if (board.HasBridge && !Crosses(board, path)) return null;
        return board;
    }

    static bool Crosses(ToppleBoard board, IReadOnlyList<ToppleMove> path)
    {
        var at = board.Start;
        foreach (var move in path)
        {
            at = board.After(at, move)!.Value;
            if (at.Tiles.Any(tile => board.At(tile) == '=')) return true;
        }
        return false;
    }

    static Dictionary<ToppleState, int> Distances(ToppleBoard board)
    {
        var steps = new Dictionary<ToppleState, int> { [board.Start] = 0 };
        var queue = new Queue<ToppleState>([board.Start]);
        while (queue.TryDequeue(out var at))
            foreach (var move in Moves)
                if (board.After(at, move) is { } next && steps.TryAdd(next, steps[at] + 1)) queue.Enqueue(next);
        return steps;
    }

    static string[] Lines(char[][] floor) => floor.Select(row => new string(row)).ToArray();
}
