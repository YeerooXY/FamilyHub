using System.Numerics;

namespace FamilyHub.Client.Core;

// Finds the ways to cover a Shapes board, for checks: the pieces with dots go next to the rings first, then the first empty
// square is filled with some unused piece in some turn and flip. Boards are cut from a solved layout, so there is always one.
public static class ShapesSolver
{
    public static Placement[]? Solve(ShapesPuzzle puzzle) => Solutions(puzzle, 1).FirstOrDefault();

    /// <summary>Different ways to solve the board, at most as many as asked for. Pieces in fixedAt stay where they are.</summary>
    public static IReadOnlyList<Placement[]> Solutions(ShapesPuzzle puzzle, int most, IReadOnlyDictionary<int, Placement>? fixedAt = null)
    {
        var board = new Board(puzzle);
        var ways = puzzle.Pieces.Select(piece => fixedAt?.TryGetValue(piece.Id, out var at) == true ? board.Ways(piece, at) : board.Ways(piece)).ToList();
        var dotted = puzzle.Pieces.Where(piece => piece.Dot is not null).Select(piece => piece.Id).ToList();
        var smallest = puzzle.Pieces.Min(piece => piece.Cells.Count);
        var found = new List<Placement[]>();
        var placed = new Placement[puzzle.Pieces.Count];
        var touching = new int[board.Numbers.Length];
        Dots(0, board.Free, 0);
        return found;

        // Every dot is needed: two at each ring. A piece with one goes only where its dot is next to a ring.
        void Dots(int next, ulong free, ulong dots)
        {
            if (found.Count >= most) return;
            if (next == dotted.Count)
            {
                if (board.Around.All(ring => BitOperations.PopCount(ring & dots) > 1)) Fill(free, dotted.Aggregate(0u, (used, piece) => used | 1u << piece));
                return;
            }
            foreach (var way in ways[dotted[next]])
            {
                if ((way.Mask & ~free) != 0) continue;
                placed[dotted[next]] = way.At;
                if (Touch(way.Mask, free & ~way.Mask)) Dots(next + 1, free & ~way.Mask, dots | way.Dot);
                Leave(way.Mask);
            }
        }

        // Counts a piece at the numbers it touches; false when a number has too many, or can no longer get enough.
        bool Touch(ulong piece, ulong free)
        {
            var good = true;
            for (var at = 0; at < touching.Length; at++)
            {
                var (around, number) = board.Numbers[at];
                if ((piece & around) != 0) touching[at]++;
                good &= touching[at] <= number && ((free & around) != 0 || touching[at] == number);
            }
            return good;
        }

        void Leave(ulong piece)
        {
            for (var at = 0; at < touching.Length; at++) if ((piece & board.Numbers[at].Around) != 0) touching[at]--;
        }

        void Fill(ulong free, uint used)
        {
            if (free == 0) { if (BitOperations.PopCount(used) == placed.Length) found.Add([.. placed]); return; }
            if (board.Pocket(free, smallest)) return;
            var first = free & (ulong)-(long)free;
            for (var piece = 0; piece < ways.Count; piece++)
            {
                if ((used >> piece & 1) != 0) continue;
                foreach (var way in ways[piece])
                {
                    if ((way.Mask & first) == 0 || (way.Mask & ~free) != 0) continue;
                    placed[piece] = way.At;
                    if (Touch(way.Mask, free & ~way.Mask)) Fill(free & ~way.Mask, used | 1u << piece);
                    Leave(way.Mask);
                    if (found.Count >= most) return;
                }
            }
        }
    }

    // The board as bits, one per square.
    private sealed class Board
    {
        private readonly ShapesPuzzle puzzle;
        private readonly ulong left, right, whole;

        public Board(ShapesPuzzle puzzle)
        {
            this.puzzle = puzzle;
            for (var row = 0; row < puzzle.Rows; row++)
            {
                left |= Bit(new(row, 0));
                right |= Bit(new(row, puzzle.Columns - 1));
                for (var column = 0; column < puzzle.Columns; column++) whole |= Bit(new(row, column));
            }
            Free = puzzle.Blocked.Concat(puzzle.Rings).Aggregate(whole, (free, cell) => free & ~Bit(cell));
            Around = [.. puzzle.Rings.Select(ring => Grown(Bit(ring)) & Free)];
            Numbers = [.. puzzle.Numbers.Select(number => (Grown(Bit(number.Key)) & Free, number.Value))];
        }

        public ulong Free { get; }
        public ulong[] Around { get; }
        public (ulong Around, int Number)[] Numbers { get; }

        private ulong Bit(Square cell) => 1UL << cell.Row * puzzle.Columns + cell.Column;
        private ulong Grown(ulong area) => (area | (area & ~right) << 1 | (area & ~left) >> 1 | area << puzzle.Columns | area >> puzzle.Columns) & whole;

        /// <summary>True when some empty squares are cut off with too few for any piece.</summary>
        public bool Pocket(ulong free, int smallest)
        {
            while (free != 0)
            {
                var area = free & (ulong)-(long)free;
                while ((Grown(area) & free) is var wider && wider != area) area = wider;
                if (BitOperations.PopCount(area) < smallest) return true;
                free &= ~area;
            }
            return false;
        }

        /// <summary>Every place a piece fits on the empty board; a piece that looks the same after a turn is listed once.</summary>
        public List<(ulong Mask, ulong Dot, Placement At)> Ways(ShapePiece piece, Placement? only = null)
        {
            var ways = new List<(ulong Mask, ulong Dot, Placement At)>();
            var seen = new HashSet<(ulong, ulong)>();
            var next = Around.Aggregate(0UL, (all, ring) => all | ring);
            for (var orientation = 0; orientation < 8; orientation++)
            {
                var cells = piece.Oriented(orientation);
                for (var row = 0; row < puzzle.Rows - cells.Max(cell => cell.Row); row++)
                for (var column = 0; column < puzzle.Columns - cells.Max(cell => cell.Column); column++)
                {
                    if (only is { } fixedAt && fixedAt != new Placement(orientation, row, column)) continue;
                    var mask = cells.Aggregate(0UL, (all, cell) => all | Bit(new(cell.Row + row, cell.Column + column)));
                    var dot = piece.DotAt(orientation) is { } at ? Bit(new(at.Row + row, at.Column + column)) : 0;
                    if ((mask & ~Free) == 0 && (dot == 0 || (dot & next) != 0) && seen.Add((mask, dot))) ways.Add((mask, dot, new(orientation, row, column)));
                }
            }
            return ways;
        }
    }
}
