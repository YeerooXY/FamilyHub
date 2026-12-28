using System.Collections.Concurrent;

namespace FamilyHub.Client.Core;

/// <summary>
/// Hard Topple boards of at least forty moves, with a pair of lifts (owner, 24 Dec 2026). A floor made at random is never that
/// long, so one is changed tile by tile, keeping every change that does not make its shortest way shorter; after that, changes
/// that open more ways to get lost. Whole numbers and plain loops only, so every device builds the same board from a seed.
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
    private static readonly ConcurrentDictionary<(string Seed, ToppleLevel Level, bool Between), ToppleBoard> Built = new();

    public static ToppleBoard Build(string seed, ToppleLevel level, bool between)
    {
        if (Built.Count > 24) Built.Clear();
        return Built.GetOrAdd((seed, level, between), board => Make(board.Seed, board.Level, board.Between));
    }

    private static ToppleBoard Make(string seed, ToppleLevel level, bool between)
    {
        var random = new SeededRandom(Shapes.StableHash("topple-hard:" + seed));
        for (var attempt = 0; attempt < 500; attempt++)
        {
            var floor = new Floor(random);
            if (floor.Lengthen(random, between ? FewestHard + random.Next(5) : Fewest + random.Next(11), between ? MostHard : int.MaxValue)
                && floor.Finished() is { } board) return board(seed) with { Level = level };
        }
        throw new InvalidOperationException("Could not build a long board.");
    }

    // The floor as one array. A state is one number: the tile, how the block lies on it, and whether the bridge is down.
    private sealed class Floor
    {
        private readonly char[] map = new char[Tiles];
        private readonly int[] steps = new int[Tiles * 6], from = new int[Tiles * 6], queue = new int[Tiles * 6];
        private readonly bool bridge;
        private int start, first, second, reached, end, weak, gaps;

        // Gaps grow from a few places, as on the other boards.
        public Floor(SeededRandom random)
        {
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
            var (tile, lie) = (state / 6, state / 2 % 3);
            return (tile, lie == 1 ? tile + 1 : lie == 2 ? tile + Columns : tile);
        }

        // How many moves the hole is away, or -1. To see how much of the floor can be reached, it goes on past the hole.
        private int Walk(bool stop)
        {
            (first, second) = (Array.IndexOf(map, 'O'), Array.LastIndexOf(map, 'O'));
            Array.Fill(steps, -1);
            (end, reached) = (-1, 1);
            (queue[0], steps[start * 6], from[start * 6]) = (start * 6, 0, -1);
            for (var next = 0; next < reached; next++)
            {
                var at = queue[next];
                if (at / 2 % 3 == 0 && map[at / 6] == 'X') { if (end < 0) end = at; if (stop) break; continue; }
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
            var (tile, lie, down) = (state / 6, state / 2 % 3, state & 1);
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
            var (a, b) = (map[tile], map[lie == 1 ? tile + 1 : lie == 2 ? tile + Columns : tile]);
            if (a == '.' || b == '.' || down == 0 && (a == '=' || b == '=') || lie == 0 && a == '~') return -1;
            if (a == 'o' || b == 'o') down ^= 1;
            if (lie == 0 && a == 'O') tile = tile == first ? second : first;
            return (tile * 3 + lie) * 2 + down;
        }
    }
}
