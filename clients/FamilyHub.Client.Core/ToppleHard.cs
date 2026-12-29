using System.Collections.Concurrent;

namespace FamilyHub.Client.Core;

/// <summary>
/// Hard Topple boards of at least forty moves, with a pair of lifts (owner, 24 Dec 2026). A floor made at random is never that
/// long, so one is changed tile by tile, keeping every change that does not make its shortest way shorter; after that, changes
/// that open more ways to get lost. Whole numbers and plain loops only, so every device builds the same board from a seed.
/// The boards since the four levels have tiles that fall as well (owner, 29 Dec 2026). Those take too long to build on a phone, so
/// BoardMaker built them ahead for Data/topple-hard.txt and Data/topple-impossible.txt.
/// </summary>
internal static class ToppleHard
{
    public const int Fewest = 40;
    // Hard since 2027: clearly longer than medium's 21 moves, clearly shorter than impossible.
    public const int FewestHard = 28, MostHard = 35;
    private const int Rows = 10, Columns = 8, Tiles = Rows * Columns, MostWeak = 8, MostGaps = 30;
    // Lifts side by side would take the block nowhere.
    private const int LiftsApart = 4;
    // A board takes a phone some time, and the screens ask for the day's boards again and again.
    private static readonly ConcurrentDictionary<string, ToppleBoard> Built = new();
    // The first boards of a list are the daily ones, in order; free play takes the others.
    private const int Daily = 1000;
    private static readonly Lazy<string[]> Hards = new(() => BoardLists.Read("FamilyHub.Topple.Hard")), Impossibles = new(() => BoardLists.Read("FamilyHub.Topple.Impossible"));

    /// <summary>A board from the list of its level, as it is, mirrored, upside down or both.</summary>
    public static ToppleBoard Listed(string seed, ToppleLevel level)
    {
        var all = (level == ToppleLevel.Hard ? Hards : Impossibles).Value;
        var (number, first, count) = Shapes.TryParseDaily(seed, out var day)
            ? (BoardLists.Days(day), 0, Daily)
            : (Shapes.StableHash(seed), Daily, all.Length - Daily);
        return Read(seed, level, all[first + number % count], number / count);
    }

    internal static IReadOnlyList<string> All(ToppleLevel level) => (level == ToppleLevel.Hard ? Hards : Impossibles).Value;

    /// <summary>A line of a list: the floor row by row, then the row and column of the first tile and the fewest moves.</summary>
    public static ToppleBoard Read(string seed, ToppleLevel level, string line, int turn)
    {
        var parts = line.Split('|');
        var at = parts[1].Split(',').Select(int.Parse).ToArray();
        var floor = Enumerable.Range(0, Rows).Select(row => parts[0].Substring(row * Columns, Columns)).ToArray();
        var (mirrored, upended) = ((turn & 1) == 1, (turn & 2) == 2);
        if (mirrored) floor = [.. floor.Select(row => new string([.. row.Reverse()]))];
        if (upended) Array.Reverse(floor);
        return new(seed, level, floor, new(upended ? Rows - 1 - at[0] : at[0], mirrored ? Columns - 1 - at[1] : at[1], ToppleLie.Upright), at[2]);
    }

    public static ToppleBoard Build(string seed)
    {
        if (Built.Count > 24) Built.Clear();
        return Built.GetOrAdd(seed, made =>
        {
            var random = new SeededRandom(Shapes.StableHash("topple-hard:" + made));
            for (var attempt = 0; attempt < 500; attempt++)
            {
                var floor = new Floor(random, 0);
                if (floor.Lengthen(random, Fewest + random.Next(11), int.MaxValue) && floor.Finished() is { } board) return board(made);
            }
            throw new InvalidOperationException("Could not build a long board.");
        });
    }

    /// <summary>A board with falling tiles as a line of its list, or null when this attempt gave none.</summary>
    public static string? Make(ToppleLevel level, SeededRandom random)
    {
        var hard = level == ToppleLevel.Hard;
        var floor = new Floor(random, hard ? 3 : 4);
        if (!floor.Lengthen(random, hard ? FewestHard + random.Next(5) : Fewest + random.Next(11), hard ? MostHard : int.MaxValue) || floor.Finished() is not { } board) return null;
        var made = board("maker");
        // The falling tiles have to matter: every shortest way crosses at least two, and if they stayed it would be clearly shorter.
        if (Fallen(made) < 2) return null;
        var lasting = made with { Floor = [.. made.Floor.Select(row => row.Replace('v', '#'))] };
        return Topple.Solve(lasting, made.Start)!.Count <= made.Best - (hard ? 6 : 8) ? string.Concat(made.Floor) + $"|{made.Start.Row},{made.Start.Column},{made.Best}" : null;
    }

    /// <summary>How many tiles fall on the way to the hole: the fewest over all shortest ways.</summary>
    internal static int Fallen(ToppleBoard board)
    {
        var seen = new HashSet<ToppleState> { board.Start };
        for (List<ToppleState> now = [board.Start]; now.Count > 0;)
        {
            var solved = now.Where(board.Solved).ToList();
            if (solved.Count > 0) return solved.Min(at => int.PopCount(at.Gone));
            now = [.. now.SelectMany(at => Topple.Moves.Select(move => board.After(at, move))).OfType<ToppleState>().Where(seen.Add)];
        }
        return 0;
    }

    // The floor as one array. A state is one number: the tile, how the block lies on it, whether the bridge is down, and
    // which falling tiles are gone.
    private sealed class Floor
    {
        private const int Places = Tiles * 6;
        private readonly char[] map = new char[Tiles];
        private readonly int[] steps, from, queue, falls = new int[Tiles];
        private readonly bool bridge;
        private int start, first, second, reached, end, weak, gaps;

        // Gaps grow from a few places, as on the other boards.
        public Floor(SeededRandom random, int falling)
        {
            (steps, from, queue) = (new int[Places << falling], new int[Places << falling], new int[Places << falling]);
            Array.Fill(map, '#');
            var missing = new List<int>();
            for (var i = 0; i < Tiles / 3; i++)
            {
                var tile = random.Next(Tiles);
                if (i % 4 != 0 && missing.Count > 0)
                {
                    tile = missing[tile % missing.Count];
                    var (row, column) = (tile / Columns, tile % Columns);
                    switch (random.Next(4)) { case 0: row--; break; case 1: row++; break; case 2: column--; break; default: column++; break; }
                    if (row < 0 || column < 0 || row >= Rows || column >= Columns) continue;
                    tile = row * Columns + column;
                }
                if (map[tile] == '.') continue;
                map[tile] = '.';
                missing.Add(tile);
            }
            for (var i = 4 + random.Next(4); i > 0; i--) Put(random, '~');
            // Two boards of three have a bridge as well.
            bridge = random.Next(3) > 0;
            if (bridge) { Put(random, 'o'); Put(random, '='); Put(random, '='); }
            var lift = Put(random, 'O');
            while (true)
            {
                var other = Put(random, 'O');
                if (Apart(lift, other) >= LiftsApart) break;
                map[other] = '#';
            }
            Put(random, 'X');
            for (var i = 0; i < falling; i++) Put(random, 'v');
            start = Put(random, '#');
            weak = map.Count(kind => kind == '~');
            gaps = map.Count(kind => kind == '.');
        }

        private static int Apart(int tile, int other) => Math.Abs(tile / Columns - other / Columns) + Math.Abs(tile % Columns - other % Columns);

        // Whether a lift may move to that tile: not next to the one that stays.
        private bool Lifts(int tile, int to) => Apart(to, Array.IndexOf(map, 'O') is var one && one != tile ? one : Array.LastIndexOf(map, 'O')) >= LiftsApart;

        private int Put(SeededRandom random, char kind)
        {
            while (true)
            {
                var tile = random.Next(Tiles);
                if (map[tile] != '#') continue;
                map[tile] = kind;
                return tile;
            }
        }

        public bool Lengthen(SeededRandom random, int target, int most)
        {
            const int changes = 6000, further = 600;
            var best = Walk(true);
            var widest = 0;
            var undo = new (int Tile, char Kind)[4];
            for (var (change, after) = (0, 0); change < changes && after < further; change++)
            {
                if (best >= target) after++;
                var (changed, startBefore, weakBefore, gapsBefore) = (0, start, weak, gaps);
                for (var i = random.Next(2); i >= 0; i--)
                {
                    var (tile, other, way) = (random.Next(Tiles), random.Next(Tiles), random.Next(6));
                    var kind = map[tile];
                    if (way == 5) { if (kind == '#') start = tile; continue; }
                    if (tile == start || other == start) continue;
                    if (way < 2) { if (kind is '#' or '~') Set(tile, '.'); else if (kind == '.') Set(tile, '#'); }
                    else if (way == 2) { if (kind == '#') Set(tile, '~'); else if (kind == '~') Set(tile, '#'); }
                    else if (kind != '#' && map[other] == '#' && (kind != 'O' || Lifts(tile, other))) { Set(other, kind); Set(tile, '#'); }
                }
                var now = weak <= MostWeak && gaps <= MostGaps ? Walk(best < target) : -1;
                if (now > 0 && now <= most && (best < target ? now >= best : now >= target && reached >= widest))
                {
                    if (best < target && now >= target) Walk(false);
                    if (now >= target) widest = reached;
                    best = now;
                    continue;
                }
                while (changed > 0) { var (tile, kind) = undo[--changed]; map[tile] = kind; }
                (start, weak, gaps) = (startBefore, weakBefore, gapsBefore);

                void Set(int tile, char kind)
                {
                    undo[changed++] = (tile, map[tile]);
                    weak += (kind == '~' ? 1 : 0) - (map[tile] == '~' ? 1 : 0);
                    gaps += (kind == '.' ? 1 : 0) - (map[tile] == '.' ? 1 : 0);
                    map[tile] = kind;
                }
            }
            return best >= target;
        }

        /// <summary>The board, if its shortest way takes a lift and crosses the bridge it has. Tiles the block never touches are gone.</summary>
        public Func<string, ToppleBoard>? Finished()
        {
            var best = Walk(false);
            var (rides, crosses) = (false, false);
            for (var at = end; at >= 0; at = from[at])
            {
                var (tile, other) = Under(at);
                rides |= tile == other && map[tile] == 'O';
                crosses |= map[tile] == '=' || map[other] == '=';
            }
            if (!rides || bridge && !crosses) return null;
            var touched = new bool[Tiles];
            for (var i = 0; i < reached; i++) { var (tile, other) = Under(queue[i]); touched[tile] = touched[other] = true; }
            touched[first] = touched[second] = true;
            var lines = new string[Rows];
            for (var row = 0; row < Rows; row++)
            {
                var line = new char[Columns];
                for (var column = 0; column < Columns; column++) line[column] = touched[row * Columns + column] ? map[row * Columns + column] : '.';
                lines[row] = new(line);
            }
            return seed => new(seed, ToppleLevel.Hard, lines, new(start / Columns, start % Columns, ToppleLie.Upright), best);
        }

        private static (int Tile, int Other) Under(int state)
        {
            var (tile, lie) = (state % Places / 6, state / 2 % 3);
            return (tile, lie == 1 ? tile + 1 : lie == 2 ? tile + Columns : tile);
        }

        // How many moves the hole is away, or -1. To see how much of the floor can be reached, it goes on past the hole.
        private int Walk(bool stop)
        {
            (first, second) = (Array.IndexOf(map, 'O'), Array.LastIndexOf(map, 'O'));
            Array.Fill(steps, -1);
            for (var (tile, bit) = (0, 1); tile < Tiles; tile++) { falls[tile] = map[tile] == 'v' ? bit : 0; if (map[tile] == 'v') bit <<= 1; }
            (end, reached) = (-1, 1);
            (queue[0], steps[start * 6], from[start * 6]) = (start * 6, 0, -1);
            for (var next = 0; next < reached; next++)
            {
                var at = queue[next];
                if (at / 2 % 3 == 0 && map[at % Places / 6] == 'X') { if (end < 0) end = at; if (stop) break; continue; }
                for (var move = 0; move < 4; move++)
                {
                    var after = After(at, move);
                    if (after < 0 || steps[after] >= 0) continue;
                    (steps[after], from[after]) = (steps[at] + 1, at);
                    queue[reached++] = after;
                }
            }
            return end < 0 ? -1 : steps[end];
        }

        // ToppleBoard.After on these numbers: 0 up, 1 right, 2 down, 3 left; upright, across or down the board.
        private int After(int state, int move)
        {
            var (gone, place) = (state / Places, state % Places);
            var (tile, lie, down) = (place / 6, place / 2 % 3, place & 1);
            var left = falls[tile] | falls[lie == 1 ? tile + 1 : lie == 2 ? tile + Columns : tile];
            var (row, column) = (tile / Columns, tile % Columns);
            switch (lie, move)
            {
                case (0, 0): row -= 2; lie = 2; break;
                case (0, 1): column++; lie = 1; break;
                case (0, 2): row++; lie = 2; break;
                case (0, _): column -= 2; lie = 1; break;
                case (1, 0): row--; break;
                case (1, 1): column += 2; lie = 0; break;
                case (1, 2): row++; break;
                case (1, _): column--; lie = 0; break;
                case (_, 0): row--; lie = 0; break;
                case (_, 1): column++; break;
                case (_, 2): row += 2; lie = 0; break;
                default: column--; break;
            }
            if (row < 0 || column < 0 || row + (lie == 2 ? 1 : 0) >= Rows || column + (lie == 1 ? 1 : 0) >= Columns) return -1;
            tile = row * Columns + column;
            var other = lie == 1 ? tile + 1 : lie == 2 ? tile + Columns : tile;
            var (a, b) = (map[tile], map[other]);
            if ((gone & (falls[tile] | falls[other])) != 0) return -1;
            if (a == '.' || b == '.' || down == 0 && (a == '=' || b == '=') || lie == 0 && a == '~') return -1;
            if (a == 'o' || b == 'o') down ^= 1;
            if (lie == 0 && a == 'O') tile = tile == first ? second : first;
            return (gone | left) * Places + (tile * 3 + lie) * 2 + down;
        }
    }
}
