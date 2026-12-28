namespace FamilyHub.Client.Core;

/// <summary>
/// Hard boards with exactly one solution (owner, 24 Dec 2026): seven rows by eight columns, eleven pieces, barriers, and two or
/// three rings. A ring is a square no piece covers; the dots of two pieces next to it make a block grow there. Without rings a
/// board of this size has hundreds of solutions.
/// Finding such a board takes about a second on a PC, so they were found ahead and are kept in Data/shapes-hard.txt, one line
/// each: the squares row by row, # for a barrier, o for a ring and a letter per piece, a capital under the piece's dot.
/// </summary>
internal static class ShapesHard
{
    public const int Rows = 7, Columns = 8;
    // The first boards are the daily ones, in order; free play takes the others.
    private const int Daily = 1000;
    private static readonly Lazy<string[]> Boards = new(() => BoardLists.Read("FamilyHub.Shapes.Hard")), Sevens = new(() => BoardLists.Read("FamilyHub.Shapes.Seven"));

    public static int Count => Boards.Value.Length;
    public static IReadOnlyList<string> AllSevens => Sevens.Value;

    /// <summary>One of the large boards. They were called hard until the end of 2026 and are impossible since; an impossible daily starts
    /// halfway through the list, clear of those that were hard dailies.</summary>
    public static ShapesPuzzle Board(string seed, ShapesLevel level)
    {
        var (number, first, count) = Shapes.TryParseDaily(seed, out var day)
            ? (day.DayNumber - HardBoards.From.DayNumber + (level == ShapesLevel.Impossible ? Daily / 2 : 0), 0, Daily)
            : (Shapes.StableHash(seed), Daily, Count - Daily);
        return Board(seed, level, Boards.Value[first + number % count], Columns, number / count);
    }

    /// <summary>A hard board since 2027: seven by seven, nine pieces, one or two rings and one solution (BoardMaker found them).</summary>
    public static ShapesPuzzle Seven(string seed)
    {
        var all = Sevens.Value;
        var (number, first, count) = Shapes.TryParseDaily(seed, out var day)
            ? (day.DayNumber - HardBoards.Levels.DayNumber, 0, Daily)
            : (Shapes.StableHash(seed), Daily, all.Length - Daily);
        return Board(seed, ShapesLevel.Hard, all[first + number % count], 7, number / count);
    }

    /// <summary>A board of the list as it is, mirrored, upside down or both.</summary>
    public static ShapesPuzzle Board(string seed, ShapesLevel level, string line, int columns, int turn)
    {
        var rows = line.Length / columns;
        var (regions, dots, blocked, rings) = (new SortedDictionary<char, List<Square>>(), new Dictionary<char, Square>(), new List<Square>(), new List<Square>());
        for (var at = 0; at < line.Length; at++)
        {
            var cell = new Square(at / columns, at % columns);
            if ((turn & 1) == 1) cell = cell with { Column = columns - 1 - cell.Column };
            if ((turn & 2) == 2) cell = cell with { Row = rows - 1 - cell.Row };
            if (line[at] == '#') { blocked.Add(cell); continue; }
            if (line[at] == 'o') { rings.Add(cell); continue; }
            var piece = char.ToLowerInvariant(line[at]);
            if (!regions.TryGetValue(piece, out var region)) regions[piece] = region = [];
            region.Add(cell);
            if (piece != line[at]) dots[piece] = cell;
        }
        // Dealt as every other board: in a random order and a random orientation, so the tray does not give the board away.
        var random = new SeededRandom(Shapes.StableHash(seed + ":Hard"));
        var order = regions.Keys.ToList();
        random.Shuffle(order);
        var pieces = new List<ShapePiece>();
        foreach (var piece in order)
        {
            var orientation = random.Next(8);
            var turned = regions[piece].Select(cell => Shapes.Transform(cell, orientation)).ToList();
            var (top, left) = (turned.Min(cell => cell.Row), turned.Min(cell => cell.Column));
            pieces.Add(new(pieces.Count, Shapes.Normalize(turned))
            {
                Dot = dots.TryGetValue(piece, out var dot) && Shapes.Transform(dot, orientation) is var at ? new Square(at.Row - top, at.Column - left) : null
            });
        }
        return new(seed, level, rows, columns, pieces, blocked) { Rings = rings };
    }
}
