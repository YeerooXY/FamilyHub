namespace FamilyHub.Client.Core;

/// <summary>What each written number covered: the notes of its own square and the same number in the notes around it. Erasing the
/// number brings them back (owner, 1 Jan 2027: only Undo did). A note that has become impossible since then stays away.</summary>
public sealed class SudokuCovered(Dictionary<int, int[]>? kept = null)
{
    /// <summary>By square and number (square * 10 + number): the square's own notes, then the squares around it that lost the number.
    /// The notes that were impossible already when they were covered stand once more, ten bits higher.</summary>
    public Dictionary<int, int[]> Kept { get; } = kept ?? [];

    /// <summary>The changes that write a number, the square itself first. A number that stood there gives back its notes around it.</summary>
    public List<(int Cell, char Value, int Notes)> Write(char[] values, int[] notes, int cell, char digit, int mark)
    {
        var (grid, marks) = Lift(values, notes, cell);
        var bit = 1 << (digit - '0');
        var around = Sudoku.Peers(cell).Where(peer => grid[peer] == '0' && (marks[peer] & bit) != 0).ToArray();
        var own = values[cell] == '0' ? notes[cell] | Impossible(values, cell, notes[cell]) << 10 : Kept.GetValueOrDefault(Key(cell, values[cell]))?[0] ?? 0;
        Kept[Key(cell, digit)] = [own, .. around];
        foreach (var peer in around) marks[peer] &= ~bit;
        grid[cell] = digit;
        marks[cell] = mark;
        return Changes(values, notes, grid, marks, cell);
    }

    /// <summary>The changes that erase a square: a number gives back its notes, and notes go away.</summary>
    public List<(int Cell, char Value, int Notes)> Erase(char[] values, int[] notes, int cell)
    {
        if (values[cell] == '0') return [(cell, '0', 0)];
        var (grid, marks) = Lift(values, notes, cell);
        return Changes(values, notes, grid, marks, cell);
    }

    private (char[] Grid, int[] Marks) Lift(char[] values, int[] notes, int cell)
    {
        char[] grid = [.. values];
        int[] marks = [.. notes];
        if (grid[cell] == '0') return (grid, marks);
        var digit = grid[cell];
        grid[cell] = '0';
        marks[cell] = 0;
        if (!Kept.TryGetValue(Key(cell, digit), out var covered) || covered.Length == 0) return (grid, marks);
        for (var note = 1; note <= 9; note++)
            if ((covered[0] & 1 << note) != 0 && ((covered[0] & 1 << note + 10) != 0 || Possible(grid, cell, note))) marks[cell] |= 1 << note;
        foreach (var peer in covered.Skip(1))
            if (peer is >= 0 and < Sudoku.Cells && grid[peer] == '0' && Possible(grid, peer, digit - '0')) marks[peer] |= 1 << (digit - '0');
        return (grid, marks);
    }

    private static int Impossible(char[] grid, int cell, int notes) =>
        Enumerable.Range(1, 9).Where(note => (notes & 1 << note) != 0 && !Possible(grid, cell, note)).Sum(note => 1 << note);

    private static bool Possible(char[] grid, int cell, int number) => !Sudoku.Peers(cell).Any(peer => grid[peer] == '0' + number);

    private static List<(int Cell, char Value, int Notes)> Changes(char[] values, int[] notes, char[] grid, int[] marks, int cell) =>
        [.. Enumerable.Range(0, Sudoku.Cells).Where(at => at == cell || grid[at] != values[at] || marks[at] != notes[at])
            .OrderBy(at => at != cell).Select(at => (at, grid[at], marks[at]))];

    private static int Key(int cell, char digit) => cell * 10 + digit - '0';
}
