using System.Globalization;

namespace FamilyHub.Client.Core;

public enum ShapesLevel { Easy, Medium, Hard, Impossible }

/// <summary>A cell of a piece or the board: row, then column.</summary>
public readonly record struct Square(int Row, int Column);

/// <summary>One piece: its cells in its starting orientation, with the top-left of its bounding box at 0,0.</summary>
public sealed record ShapePiece(int Id, IReadOnlyList<Square> Cells)
{
    /// <summary>The piece turned and flipped: orientations 0 to 3 are quarter turns, 4 to 7 the same after a mirror flip.</summary>
    public IReadOnlyList<Square> Oriented(int orientation) => Shapes.Normalize(Cells.Select(cell => Shapes.Transform(cell, orientation)));

    /// <summary>The end square with a dot, in the starting orientation. Only some pieces of a board with rings have one.</summary>
    public Square? Dot { get; init; }

    /// <summary>The square nearest the middle, in the given orientation. The piece is held by it, so it turns under the pointer instead of jumping away.</summary>
    public Square Held(int orientation)
    {
        var (row, column) = (Cells.Average(cell => cell.Row), Cells.Average(cell => cell.Column));
        return Moved(Cells.MinBy(cell => (cell.Row - row) * (cell.Row - row) + (cell.Column - column) * (cell.Column - column)), orientation);
    }

    /// <summary>The square with the dot, in the given orientation.</summary>
    public Square? DotAt(int orientation) => Dot is { } dot ? Moved(dot, orientation) : null;

    // One of the piece's squares after turning and flipping, counted from the top-left of the turned piece.
    private Square Moved(Square cell, int orientation)
    {
        var turned = Cells.Select(other => Shapes.Transform(other, orientation)).ToList();
        var at = Shapes.Transform(cell, orientation);
        return new(at.Row - turned.Min(other => other.Row), at.Column - turned.Min(other => other.Column));
    }
}

/// <summary>A board of rows and columns cut into pieces of different shapes. Any way of covering every square except the barriers with every piece wins.</summary>
public sealed record ShapesPuzzle(string Seed, ShapesLevel Level, int Rows, int Columns, IReadOnlyList<ShapePiece> Pieces, IReadOnlyList<Square> Blocked)
{
    /// <summary>Squares no piece covers. A block grows in a ring once the dots of two pieces are next to it, and the board wins only with every ring filled.</summary>
    public IReadOnlyList<Square> Rings { get; init; } = [];

    /// <summary>Barriers with a number: so many different pieces have to touch their sides (owner, 29 Dec 2026).</summary>
    public IReadOnlyDictionary<Square, int> Numbers { get; init; } = new Dictionary<Square, int>();
}

/// <summary>
/// Random numbers from a seed (SplitMix64), the same on every device. Draw from it only in plain loops: inside a LINQ sort the
/// number of draws depends on the build, and phones use another LINQ build than Windows, so each side cut its own daily board.
/// </summary>
internal sealed class SeededRandom(int seed)
{
    private ulong state = (ulong)(uint)seed;

    public int Next(int below)
    {
        state += 0x9E3779B97F4A7C15;
        var value = state;
        value = (value ^ (value >> 30)) * 0xBF58476D1CE4E5B9;
        value = (value ^ (value >> 27)) * 0x94D049BB133111EB;
        return (int)((value ^ (value >> 31)) % (ulong)below);
    }

    public T Pick<T>(IReadOnlyList<T> items) => items[Next(items.Count)];

    public void Shuffle<T>(IList<T> items)
    {
        for (var i = items.Count - 1; i > 0; i--)
        {
            var j = Next(i + 1);
            (items[i], items[j]) = (items[j], items[i]);
        }
    }
}

// Shapes: cover a rectangle with every piece, each turned and flipped as needed, with no gaps and no overlaps. Barriers stay uncovered.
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

    /// <summary>One daily board per level (owner, 21 Dec 2026): "daily-2026-12-22-easy". Seeds without a level are the boards
    /// from before, when the weekday chose the level.</summary>
    public static string DailySeed(DateOnly day, string level) => DailySeed(day) + "-" + level.ToLowerInvariant();

    public static bool TryParseDaily(string seed, out DateOnly day)
    {
        day = default;
        const int length = 16; // "daily-yyyy-MM-dd"
        return seed.StartsWith("daily-", StringComparison.Ordinal) && seed.Length >= length
            && (seed.Length == length || seed[length] == '-' && seed[(length + 1)..] is "easy" or "medium" or "hard" or "impossible")
            && DateOnly.TryParseExact(seed["daily-".Length..length], "yyyy-MM-dd", CultureInfo.InvariantCulture, DateTimeStyles.None, out day);
    }

    /// <summary>A daily board from before boards had a level in their seed; its level came from the weekday.</summary>
    public static bool IsWeekdayDaily(string seed, out DateOnly day) => TryParseDaily(seed, out day) && seed.Length == 16;

    /// <summary>The day's board at the weekday's level, the one the screen opens first.</summary>
    public static ShapesPuzzle Featured(DateOnly day) => Daily(day, DailyLevel(day));

    public static ShapesPuzzle Daily(DateOnly day, ShapesLevel level) => Generate(DailySeed(day, level.ToString()), level);

    /// <summary>The board a seed and level cut, daily or not.</summary>
    public static ShapesPuzzle FromSeed(string seed, ShapesLevel level) => IsWeekdayDaily(seed, out var day) ? Daily(day) : Generate(seed, level);

    // Monday and Tuesday are easy, Wednesday to Friday medium, the weekend hard (as in Sudoku).
    public static ShapesLevel DailyLevel(DateOnly day) => day.DayOfWeek switch
    {
        DayOfWeek.Monday or DayOfWeek.Tuesday => ShapesLevel.Easy,
        DayOfWeek.Saturday or DayOfWeek.Sunday => ShapesLevel.Hard,
        _ => ShapesLevel.Medium
    };

    public static ShapesPuzzle Daily(DateOnly day) => Generate(DailySeed(day), DailyLevel(day));

    /// <summary>A seed for a new board of one's own.</summary>
    public static string NewSeed(ShapesLevel level) => HardBoards.NewSeed(level == ShapesLevel.Hard);

    /// <summary>Goes up whenever the generator cuts different boards from the same seed, so a game saved on an older board is not laid over a new one.</summary>
    public const int Version = 2;

    public static ShapesPuzzle Generate(string seed, ShapesLevel level)
    {
        if (level == ShapesLevel.Impossible || level == ShapesLevel.Hard && HardBoards.Between(seed)) return ShapesHard.Listed(seed, level);
        if (level == ShapesLevel.Hard && HardBoards.Has(seed)) return ShapesHard.Board(seed);
        var (rows, columns, smallest, largest) = Size(level);
        var random = new SeededRandom(StableHash(seed + ":" + level));
        for (var attempt = 0; attempt < 5000; attempt++)
        {
            // Drawn again each time: barriers can wall off a corner too small for any piece.
            var blocked = Barriers(rows, columns, level, random);
            if (Cut(rows, columns, smallest, largest, blocked, random) is not { } regions) continue;
            var shapes = regions.Select(region => Canonical(region)).ToList();
            if (shapes.Distinct().Count() != shapes.Count) continue;
            // Pieces are dealt in a random order and a random orientation, so the tray does not give the board away.
            random.Shuffle(regions);
            var pieces = new List<ShapePiece>();
            foreach (var region in regions)
            {
                var orientation = random.Next(8);
                pieces.Add(new(pieces.Count, Normalize(region.Select(cell => Transform(cell, orientation)))));
            }
            return new(seed, level, rows, columns, pieces, blocked);
        }
        throw new InvalidOperationException("Could not cut a board into different shapes.");
    }

    // Some boards have barriers: squares no piece may cover. They sit in pairs mirrored through the middle of the board, and a
    // board with an odd side may also have one in the middle. Harder boards have them more often and have more of them.
    private static List<Square> Barriers(int rows, int columns, ShapesLevel level, SeededRandom random)
    {
        int[] choices = level switch { ShapesLevel.Easy => [0, 0, 1], ShapesLevel.Medium => [0, 1, 2], _ => [0, 1, 2, 2] };
        var pairs = choices[random.Next(choices.Length)];
        var blocked = new List<Square>();
        if (pairs == 0) return blocked;
        if (rows % 2 == 1 && columns % 2 == 1 && random.Next(2) == 0) blocked.Add(new(rows / 2, columns / 2));
        for (var pair = 0; pair < pairs;)
        {
            var cell = new Square(random.Next(rows), random.Next(columns));
            var mirrored = new Square(rows - 1 - cell.Row, columns - 1 - cell.Column);
            if (cell == mirrored || blocked.Contains(cell)) continue;
            blocked.Add(cell);
            blocked.Add(mirrored);
            pair++;
        }
        return blocked;
    }

    // Grows regions one at a time from the emptiest corner of what is left, so no cell is cut off on its own.
    internal static List<List<Square>>? Cut(int rows, int columns, int smallest, int largest, IReadOnlyList<Square> blocked, SeededRandom random)
    {
        // -1 is an empty square; a barrier belongs to no region and is never free.
        var owner = new int[rows, columns];
        for (var r = 0; r < rows; r++) for (var c = 0; c < columns; c++) owner[r, c] = -1;
        foreach (var cell in blocked) owner[cell.Row, cell.Column] = int.MaxValue;
        if (HasSmallPocket(owner, rows, columns, smallest)) return null;
        var regions = new List<List<Square>>();
        var left = rows * columns - blocked.Count;
        while (left > 0)
        {
            var start = random.Pick(Tightest(owner, rows, columns));
            var target = left <= largest ? left : smallest + random.Next(largest - smallest + 1);
            if (left - target is > 0 and var rest && rest < smallest) target = left - smallest;
            if (target < smallest) return null;
            var region = new List<Square> { start };
            owner[start.Row, start.Column] = regions.Count;
            while (region.Count < target)
            {
                var frontier = region.SelectMany(cell => Neighbours(cell, rows, columns)).Where(n => owner[n.Row, n.Column] < 0).Distinct().ToList();
                if (frontier.Count == 0) return null;
                var next = random.Pick(frontier);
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

    // The empty squares with the fewest empty neighbours.
    private static List<Square> Tightest(int[,] owner, int rows, int columns)
    {
        var tightest = new List<Square>();
        var fewest = int.MaxValue;
        for (var r = 0; r < rows; r++)
        for (var c = 0; c < columns; c++)
        {
            if (owner[r, c] >= 0) continue;
            var free = Neighbours(new(r, c), rows, columns).Count(n => owner[n.Row, n.Column] < 0);
            if (free > fewest) continue;
            if (free < fewest) { fewest = free; tightest.Clear(); }
            tightest.Add(new(r, c));
        }
        return tightest;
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

    public static IEnumerable<Square> Neighbours(Square cell, int rows, int columns)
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
    internal static int StableHash(string text)
    {
        var hash = 2166136261u;
        foreach (var letter in text) hash = (hash ^ letter) * 16777619u;
        return (int)(hash & 0x7fffffff);
    }
}
