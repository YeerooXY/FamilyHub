using System.Globalization;

namespace FamilyHub.Client.Core;

public enum ShapesLevel { Easy, Medium, Hard }

/// <summary>A cell of a piece or the board: row, then column.</summary>
public readonly record struct Square(int Row, int Column);

/// <summary>One piece: its cells in its starting orientation, with the top-left of its bounding box at 0,0.</summary>
public sealed record ShapePiece(int Id, IReadOnlyList<Square> Cells)
{
    /// <summary>The piece turned and flipped: orientations 0 to 3 are quarter turns, 4 to 7 the same after a mirror flip.</summary>
    public IReadOnlyList<Square> Oriented(int orientation) => Shapes.Normalize(Cells.Select(cell => Shapes.Transform(cell, orientation)));
}

/// <summary>A board of rows and columns cut into pieces of different shapes. Any way of covering the board with every piece wins.</summary>
public sealed record ShapesPuzzle(string Seed, ShapesLevel Level, int Rows, int Columns, IReadOnlyList<ShapePiece> Pieces);

// Shapes: cover a rectangle with every piece, each turned and flipped as needed, with no gaps and no overlaps.
// The same seed always cuts the same board on every device, so the family shares one daily puzzle.
public static class Shapes
{
    private static readonly DateOnly Epoch = new(2026, 1, 1);

    public static (int Rows, int Columns, int Smallest, int Largest) Size(ShapesLevel level) => level switch
    {
        ShapesLevel.Easy => (5, 5, 3, 5),
        ShapesLevel.Medium => (6, 6, 4, 5),
        _ => (7, 7, 4, 6),
    };

    public static string DailySeed(DateOnly day) => "daily-" + day.ToString("yyyy-MM-dd", CultureInfo.InvariantCulture);

    public static bool TryParseDaily(string seed, out DateOnly day)
    {
        day = default;
        return seed.StartsWith("daily-", StringComparison.Ordinal) &&
            DateOnly.TryParseExact(seed["daily-".Length..], "yyyy-MM-dd", CultureInfo.InvariantCulture, DateTimeStyles.None, out day);
    }

    // Monday and Tuesday are easy, Wednesday to Friday medium, the weekend hard (as in Sudoku).
    public static ShapesLevel DailyLevel(DateOnly day) => day.DayOfWeek switch
    {
        DayOfWeek.Monday or DayOfWeek.Tuesday => ShapesLevel.Easy,
        DayOfWeek.Saturday or DayOfWeek.Sunday => ShapesLevel.Hard,
        _ => ShapesLevel.Medium
    };

    public static ShapesPuzzle Daily(DateOnly day) => Generate(DailySeed(day), DailyLevel(day));

    public static ShapesPuzzle Generate(string seed, ShapesLevel level)
    {
        var (rows, columns, smallest, largest) = Size(level);
        var random = new Random(StableHash(seed + ":" + level));
        for (var attempt = 0; attempt < 5000; attempt++)
        {
            if (Cut(rows, columns, smallest, largest, random) is not { } regions) continue;
            var shapes = regions.Select(region => Canonical(region)).ToList();
            if (shapes.Distinct().Count() != shapes.Count) continue;
            // Pieces are dealt in a random order and a random orientation, so the tray does not give the board away.
            var pieces = regions.OrderBy(_ => random.Next())
                .Select((region, index) => (region, index, orientation: random.Next(8)))
                .Select(item => new ShapePiece(item.index, Normalize(item.region.Select(cell => Transform(cell, item.orientation)))))
                .ToList();
            return new(seed, level, rows, columns, pieces);
        }
        throw new InvalidOperationException("Could not cut a board into different shapes.");
    }

    // Grows regions one at a time from the emptiest corner of what is left, so no cell is cut off on its own.
    private static List<List<Square>>? Cut(int rows, int columns, int smallest, int largest, Random random)
    {
        var owner = new int[rows, columns];
        for (var r = 0; r < rows; r++) for (var c = 0; c < columns; c++) owner[r, c] = -1;
        var regions = new List<List<Square>>();
        var left = rows * columns;
        while (left > 0)
        {
            var start = Enumerable.Range(0, rows * columns).Select(i => new Square(i / columns, i % columns))
                .Where(cell => owner[cell.Row, cell.Column] < 0)
                .OrderBy(cell => Neighbours(cell, rows, columns).Count(n => owner[n.Row, n.Column] < 0)).ThenBy(_ => random.Next()).First();
            var target = left <= largest ? left : random.Next(smallest, largest + 1);
            if (left - target is > 0 and var rest && rest < smallest) target = left - smallest;
            if (target < smallest) return null;
            var region = new List<Square> { start };
            owner[start.Row, start.Column] = regions.Count;
            while (region.Count < target)
            {
                var frontier = region.SelectMany(cell => Neighbours(cell, rows, columns)).Where(n => owner[n.Row, n.Column] < 0).Distinct().ToList();
                if (frontier.Count == 0) return null;
                var next = frontier[random.Next(frontier.Count)];
                owner[next.Row, next.Column] = regions.Count;
                region.Add(next);
            }
            regions.Add(region);
            left -= target;
            // A pocket of empty cells smaller than a piece can never be filled; start again.
            if (HasSmallPocket(owner, rows, columns, smallest)) return null;
        }
        return regions;
    }

    private static bool HasSmallPocket(int[,] owner, int rows, int columns, int smallest)
    {
        var seen = new bool[rows, columns];
        for (var r = 0; r < rows; r++)
        for (var c = 0; c < columns; c++)
        {
            if (owner[r, c] >= 0 || seen[r, c]) continue;
            var size = 0;
            var stack = new Stack<Square>([new Square(r, c)]);
            seen[r, c] = true;
            while (stack.TryPop(out var cell))
            {
                size++;
                foreach (var n in Neighbours(cell, rows, columns))
                    if (owner[n.Row, n.Column] < 0 && !seen[n.Row, n.Column]) { seen[n.Row, n.Column] = true; stack.Push(n); }
            }
            if (size < smallest) return true;
        }
        return false;
    }

    private static IEnumerable<Square> Neighbours(Square cell, int rows, int columns)
    {
        if (cell.Row > 0) yield return cell with { Row = cell.Row - 1 };
        if (cell.Row < rows - 1) yield return cell with { Row = cell.Row + 1 };
        if (cell.Column > 0) yield return cell with { Column = cell.Column - 1 };
        if (cell.Column < columns - 1) yield return cell with { Column = cell.Column + 1 };
    }

    /// <summary>Quarter turns clockwise for orientations 0 to 3; 4 to 7 mirror the piece first.</summary>
    public static Square Transform(Square cell, int orientation)
    {
        var (row, column) = orientation >= 4 ? (cell.Row, -cell.Column) : (cell.Row, cell.Column);
        for (var turn = 0; turn < orientation % 4; turn++) (row, column) = (column, -row);
        return new(row, column);
    }

    /// <summary>The orientation after a quarter turn clockwise, or after a mirror flip left to right.</summary>
    public static int Turned(int orientation) => orientation >= 4 ? 4 + (orientation + 1) % 4 : (orientation + 1) % 4;
    public static int Flipped(int orientation) => orientation >= 4 ? (8 - orientation) % 4 : 4 + (4 - orientation) % 4;

    public static IReadOnlyList<Square> Normalize(IEnumerable<Square> cells)
    {
        var list = cells.ToList();
        var top = list.Min(cell => cell.Row);
        var left = list.Min(cell => cell.Column);
        return list.Select(cell => new Square(cell.Row - top, cell.Column - left)).OrderBy(cell => cell.Row).ThenBy(cell => cell.Column).ToList();
    }

    /// <summary>One text per shape, the same for every turn and flip of it.</summary>
    public static string Canonical(IEnumerable<Square> cells)
    {
        var list = cells.ToList();
        return Enumerable.Range(0, 8).Select(orientation => string.Join(";", Normalize(list.Select(cell => Transform(cell, orientation)))
            .Select(cell => cell.Row + "," + cell.Column))).Min(StringComparer.Ordinal)!;
    }

    // string.GetHashCode changes between runs, so seeds use FNV-1a.
    private static int StableHash(string text)
    {
        var hash = 2166136261u;
        foreach (var letter in text) hash = (hash ^ letter) * 16777619u;
        return (int)(hash & 0x7fffffff);
    }
}
