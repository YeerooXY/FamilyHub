using System.Numerics;

namespace FamilyHub.Client.Core;

/// <summary>One screen of a lesson that is explained step by step: a sentence and what the board shows with it.</summary>
public sealed record SudokuStep(string Text, IReadOnlyList<int> Values)
{
    /// <summary>The squares the sentence is about.</summary>
    public IReadOnlyList<int> Goal { get; init; } = [];
    /// <summary>The numbers that stand in a square in the case shown.</summary>
    public IReadOnlyDictionary<int, int> Written { get; init; } = new Dictionary<int, int>();
    /// <summary>The numbers written small, one bit each.</summary>
    public IReadOnlyDictionary<int, int> Notes { get; init; } = new Dictionary<int, int>();
    /// <summary>The numbers crossed out.</summary>
    public IReadOnlyList<(int Cell, int Digit)> Out { get; init; } = [];
    public IReadOnlySet<int> Lit { get; init; } = new HashSet<int>();
}

/// <summary>The two wings and the forcing chain, one idea at a time (owner, 29 Dec 2026: the rule in one sentence was hard to understand).
/// All rest on two cases: whichever is true, the same follows.</summary>
public static class SudokuWalk
{
    public static IReadOnlyList<SudokuStep> For(SudokuLesson lesson) => lesson.Strategy switch
    {
        "x-wing" => XWing(lesson),
        "y-wing" => YWing(lesson),
        "forcing-chain" => Chain(lesson),
        _ => []
    };

    /// <summary>The question on the boards to practise on.</summary>
    public static SudokuStep? Ask(SudokuLesson lesson) => lesson.Strategy switch
    {
        "x-wing" when Rows(lesson) => new("Find two rows where the {0} fits in only two squares, both times in the same columns.", lesson.Digits),
        "x-wing" => new("Find two columns where the {0} fits in only two squares, both times in the same rows.", lesson.Digits),
        "y-wing" => new("Find a square with two numbers that forces the {0} into one of two others. Tap all three.", lesson.Digits),
        "forcing-chain" => new("The green square holds {0} or {1}. Follow both. Tap the first square that gets the same number either way.", Starts(lesson)),
        _ => null
    };

    private static int[] Starts(SudokuLesson lesson) => [.. lesson.Chains.Select(chain => chain[0].Digit)];

    private static List<SudokuStep> Chain(SudokuLesson lesson)
    {
        var (start, end, digit) = (lesson.Chains[0][0].Cell, lesson.Cells[0], lesson.Digits[0]);
        var notes = lesson.Chains.SelectMany(chain => chain).Select(link => link.Cell).Distinct().ToDictionary(cell => cell, lesson.Marks);
        // One link a screen: the newest square is the yellow one, the ones before it stay green.
        IEnumerable<SudokuStep> Follow(IReadOnlyList<(int Cell, int Digit)> chain) => Enumerable.Range(1, chain.Count - 1).Select(at =>
            new SudokuStep(at == 1 ? "If it is {0}, this square has only the {1} left." : "That leaves only the {1} here.", [chain[0].Digit, chain[at].Digit])
            {
                Goal = [chain[at].Cell],
                Written = chain.Take(at + 1).ToDictionary(link => link.Cell, link => link.Digit),
                Notes = notes.Where(note => chain.Take(at + 1).All(link => link.Cell != note.Key)).ToDictionary()
            });
        return
        [
            new("This square holds {0} or {1}.", Starts(lesson)) { Goal = [start], Notes = notes },
            .. lesson.Chains.SelectMany(Follow),
            new("Either way, this square is {0}. Write it in.", [digit])
                { Goal = [end], Written = new Dictionary<int, int> { [end] = digit }, Notes = notes.Where(note => note.Key != end).ToDictionary() }
        ];
    }

    private static bool Rows(SudokuLesson lesson) => lesson.House < 9;

    private static List<SudokuStep> XWing(SudokuLesson lesson)
    {
        var (cells, digit, rows) = (lesson.Cells, lesson.Digits[0], Rows(lesson));
        int[] values = [digit];
        HashSet<int> Line(params int[] of) => [.. Enumerable.Range(0, Sudoku.Cells).Where(cell => of.Any(corner => rows ? corner / 9 == cell / 9 : corner % 9 == cell % 9))];
        HashSet<int> Across(params int[] of) => [.. Enumerable.Range(0, Sudoku.Cells).Where(cell => of.Any(corner => rows ? corner % 9 == cell % 9 : corner / 9 == cell / 9))];
        Dictionary<int, int> Small(IEnumerable<int> of) => of.ToDictionary(cell => cell, _ => 1 << digit);
        // The number in one corner leaves only the opposite corner to the other line.
        SudokuStep Case(string text, int first, int second) => new(text, values)
        {
            Written = new Dictionary<int, int> { [first] = digit, [second] = digit },
            Out = [.. cells.Where(cell => cell != first && cell != second).Select(cell => (cell, digit))],
            Lit = Across(first)
        };
        return
        [
            new(rows ? "In this row, the {0} fits in only two squares." : "In this column, the {0} fits in only two squares.", values)
                { Goal = [.. cells.Take(2)], Notes = Small(cells.Take(2)), Lit = Line(cells[0]) },
            new(rows ? "In this row too, and in the same two columns." : "In this column too, and in the same two rows.", values)
                { Goal = cells, Notes = Small(cells), Lit = Line(cells[0], cells[2]) },
            Case(rows ? "If one {0} is here, the other row has only this square left: a column holds one {0}." : "If one {0} is here, the other column has only this square left: a row holds one {0}.", cells[0], cells[3]),
            Case("Or it is the other way round.", cells[1], cells[2]),
            new(rows ? "Either way, both columns have their {0}. Cross it out in the rest of them." : "Either way, both rows have their {0}. Cross it out in the rest of them.", values)
                { Goal = cells, Notes = Small(cells), Out = lesson.Gone, Lit = Across([.. cells]) }
        ];
    }

    private static List<SudokuStep> YWing(SudokuLesson lesson)
    {
        var (middle, digit) = (lesson.Cells[0], lesson.Digits[0]);
        int[] outer = [lesson.Cells[1], lesson.Cells[2]];
        var notes = lesson.Cells.ToDictionary(cell => cell, lesson.Marks);
        // The number an outer square shares with the middle one; with that in the middle, the outer square keeps the other.
        int Shared(int cell) => BitOperations.TrailingZeroCount(notes[cell] & notes[middle]);
        SudokuStep Case(int cell) => new("If it is {0}, this square has only the {1} left.", [Shared(cell), digit])
        {
            Written = new Dictionary<int, int> { [middle] = Shared(cell), [cell] = digit },
            Notes = notes.Where(note => note.Key != middle && note.Key != cell).ToDictionary()
        };
        return
        [
            new("This square holds {0} or {1}.", [.. outer.Select(Shared).Order()]) { Goal = [middle], Notes = notes },
            .. outer.OrderBy(Shared).Select(Case),
            new("Either way, one of the two is {0}. The crossed squares share a line or box with both, so they cannot be {0}.", [digit])
                { Goal = outer, Notes = notes, Out = lesson.Gone }
        ];
    }
}
