namespace FamilyHub.Client.Core;

/// <summary>
/// Impossible Sudokus (owner, 29 Dec 2026: for a player too good for hard). Two of three hard boards need only the simplest step.
/// These need the steps the training calls expert, or harder ones, at least four times, and always come out without a guess.
/// Finding one can take a PC more than a second, so BoardMaker found them ahead into Data/sudoku-impossible.txt. The seed picks a
/// board and shuffles it: other numbers, other rows and columns, turned over. That changes its look and none of its steps.
/// </summary>
internal static class SudokuImpossible
{
    // The first boards are the daily ones, in order; free play takes the others.
    private const int Daily = 1000;
    private static readonly DateOnly First = new(2026, 12, 29);
    private static readonly Lazy<string[]> Boards = new(() => BoardLists.Read("FamilyHub.Sudoku.Impossible"));

    public static IReadOnlyList<string> All => Boards.Value;

    /// <summary>Whether a board needs hard steps (X-wing and up) at least four times and at most twelve, with some of the middle ones.</summary>
    public static bool Fits(ReadOnlySpan<int> steps)
    {
        var (middle, hard) = (0, 0);
        for (var kind = (int)SudokuLogic.Step.Locked; kind < steps.Length; kind++)
            if (kind < (int)SudokuLogic.Step.XWing) middle += steps[kind]; else hard += steps[kind];
        return hard is >= 4 and <= 12 && middle >= 2;
    }

    public static SudokuPuzzle Make(string seed)
    {
        var boards = Boards.Value;
        var givens = boards[Shapes.TryParseDaily(seed, out var day) ? Math.Max(0, day.DayNumber - First.DayNumber) % Daily : Daily + Shapes.StableHash(seed) % (boards.Length - Daily)];
        var random = new SeededRandom(Shapes.StableHash("sudoku-impossible:" + seed));
        int[] digits = [1, 2, 3, 4, 5, 6, 7, 8, 9];
        random.Shuffle(digits);
        var (rows, columns, over) = (Lines(random), Lines(random), random.Next(2) == 1);
        var grid = new int[Sudoku.Cells];
        for (var cell = 0; cell < grid.Length; cell++)
        {
            var (row, column) = (rows[cell / 9], columns[cell % 9]);
            var digit = givens[over ? column * 9 + row : row * 9 + column] - '0';
            grid[cell] = digit == 0 ? 0 : digits[digit - 1];
        }
        return new(string.Concat(grid), string.Concat(SudokuLogic.Solve(grid)!), SudokuLevel.Impossible, seed);
    }

    // The nine rows in another order that keeps the boxes: the three bands change places, and so do the rows in each.
    private static int[] Lines(SeededRandom random)
    {
        int[] bands = [0, 1, 2];
        random.Shuffle(bands);
        var lines = new int[9];
        for (var band = 0; band < 3; band++)
        {
            int[] inside = [0, 1, 2];
            random.Shuffle(inside);
            for (var i = 0; i < 3; i++) lines[band * 3 + i] = bands[band] * 3 + inside[i];
        }
        return lines;
    }
}

/// <summary>The lists of boards in Data, one board a line.</summary>
internal static class BoardLists
{
    /// <summary>Which board of a list a day gets: they start on 26 December 2026, and earlier days count from the end of the list.</summary>
    public static int Days(DateOnly day) => day.DayNumber - HardBoards.From.DayNumber is var days && days < 0 ? days + 1000 : days;

    public static string[] Read(string name)
    {
        using var stream = typeof(BoardLists).Assembly.GetManifestResourceStream(name) ?? throw new InvalidOperationException("Boards are missing: " + name);
        using var reader = new StreamReader(stream);
        var lines = new List<string>();
        while (reader.ReadLine() is { } line) if (line.Length > 0) lines.Add(line);
        return [.. lines];
    }
}
