namespace FamilyHub.Client.Core;

/// <summary>
/// Hard boards with exactly one solution (owner, 24 Dec 2026): seven rows by eight columns, eleven pieces, barriers, and two or
/// three rings. A ring is a square no piece covers; the dots of two pieces next to it make a block grow there. Without rings a
/// board of this size has hundreds of solutions.
/// Finding such a board takes about a second on a PC, so they were found ahead and are kept in Data/shapes-hard.txt, one line
/// each: the squares row by row, # for a barrier, a digit for a barrier with a number, o for a ring and a letter per piece, a capital under the piece's dot.
/// </summary>
internal static class ShapesHard
{
    public const int Rows = 7, Columns = 8;
    // The first boards are the daily ones, in order; free play takes the others.
    private const int Daily = 1000;
    private static readonly Lazy<string[]> Boards = new(() => BoardLists.Read("FamilyHub.Shapes.Hard")), Sevens = new(() => BoardLists.Read("FamilyHub.Shapes.Seven")), Eights = new(() => BoardLists.Read("FamilyHub.Shapes.Eight"));

    public static IReadOnlyList<string> Large => Boards.Value;
    public static IReadOnlyList<string> AllSevens => Sevens.Value;
    public static IReadOnlyList<string> AllEights => Eights.Value;

    /// <summary>One of the large boards that were called hard from 26 to 31 December 2026.</summary>
    public static ShapesPuzzle Board(string seed) => Pick(seed, ShapesLevel.Hard, Boards.Value, Columns);

    /// <summary>The boards since the four levels, with one solution, rings and numbers (BoardMaker found them): seven by seven with nine pieces
    /// for hard, seven by eight with eleven for impossible.</summary>
    public static ShapesPuzzle Listed(string seed, ShapesLevel level) => level == ShapesLevel.Hard ? Pick(seed, level, Sevens.Value, 7) : Pick(seed, level, Eights.Value, Columns);

    private static ShapesPuzzle Pick(string seed, ShapesLevel level, string[] all, int columns)
    {
        var (number, first, count) = Shapes.TryParseDaily(seed, out var day)
            ? (BoardLists.Days(day), 0, Daily)
            : (Shapes.StableHash(seed), Daily, all.Length - Daily);
        return Board(seed, level, all[first + number % count], columns, number / count);
    }

    /// <summary>A board of the list as it is, mirrored, upside down or both.</summary>
    public static ShapesPuzzle Board(string seed, ShapesLevel level, string line, int columns, int turn)
    {
        var rows = line.Length / columns;
        var (regions, dots, blocked, rings) = (new SortedDictionary<char, List<Square>>(), new Dictionary<char, Square>(), new List<Square>(), new List<Square>());
        var numbers = new Dictionary<Square, int>();
        for (var at = 0; at < line.Length; at++)
        {
            var cell = new Square(at / columns, at % columns);
            if ((turn & 1) == 1) cell = cell with { Column = columns - 1 - cell.Column };
            if ((turn & 2) == 2) cell = cell with { Row = rows - 1 - cell.Row };
            if (line[at] == '#' || char.IsAsciiDigit(line[at])) { blocked.Add(cell); if (line[at] != '#') numbers[cell] = line[at] - '0'; continue; }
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
        return new(seed, level, rows, columns, pieces, blocked) { Rings = rings, Numbers = numbers };
    }
}
