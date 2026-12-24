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
    private static readonly Lazy<string[]> Boards = new(Read);

    public static int Count => Boards.Value.Length;

    public static ShapesPuzzle Board(string seed)
    {
        var (number, first, count) = Shapes.TryParseDaily(seed, out var day)
            ? (day.DayNumber - HardBoards.From.DayNumber, 0, Daily)
            : (Shapes.StableHash(seed), Daily, Count - Daily);
        return Board(seed, first + number % count, number / count);
    }

    /// <summary>A board of the list as it is, mirrored, upside down or both.</summary>
    public static ShapesPuzzle Board(string seed, int index, int turn)
    {
        var line = Boards.Value[index];
        var (regions, dots, blocked, rings) = (new SortedDictionary<char, List<Square>>(), new Dictionary<char, Square>(), new List<Square>(), new List<Square>());
        for (var at = 0; at < line.Length; at++)
        {
            var cell = new Square(at / Columns, at % Columns);
            if ((turn & 1) == 1) cell = cell with { Column = Columns - 1 - cell.Column };
            if ((turn & 2) == 2) cell = cell with { Row = Rows - 1 - cell.Row };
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
        return new(seed, ShapesLevel.Hard, Rows, Columns, pieces, blocked) { Rings = rings };
    }

    private static string[] Read()
    {
        using var stream = typeof(ShapesHard).Assembly.GetManifestResourceStream("FamilyHub.Shapes.Hard")
            ?? throw new InvalidOperationException("The hard Shapes boards are missing.");
        using var reader = new StreamReader(stream);
        var lines = new List<string>();
        while (reader.ReadLine() is { } line) if (line.Length > 0) lines.Add(line);
        return [.. lines];
    }
}
