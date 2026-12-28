using System.Numerics;

namespace FamilyHub.Client.Core;

/// <summary>
/// Solves a Sudoku the way a person does, always with the easiest step there is, and keeps count of the steps. Impossible boards
/// (owner, 29 Dec 2026) are chosen with it: they need the hardest steps several times and never a guess.
/// </summary>
internal sealed class SudokuLogic
{
    /// <summary>The kinds of steps, easiest first.</summary>
    public enum Step { Single, Locked, Pair, Triple, XWing, YWing, Swordfish, XyzWing, Colours }

    private static readonly int[][] Houses = [.. Enumerable.Range(0, 27).Select(house => Enumerable.Range(0, Sudoku.Cells).Where(cell => SudokuLesson.InHouse(cell, house)).ToArray())];
    private static readonly int[][] Peers = [.. Enumerable.Range(0, Sudoku.Cells).Select(cell => Sudoku.Peers(cell).ToArray())];
    private static readonly bool[] Near = [.. Enumerable.Range(0, Sudoku.Cells * Sudoku.Cells).Select(at => Sudoku.ArePeers(at / Sudoku.Cells, at % Sudoku.Cells))];

    private readonly int[] marks = new int[Sudoku.Cells];
    private readonly bool[] set = new bool[Sudoku.Cells];
    private int left = Sudoku.Cells;

    private SudokuLogic(ReadOnlySpan<int> givens)
    {
        Array.Fill(marks, 0b11_1111_1110);
        for (var cell = 0; cell < givens.Length; cell++) if (givens[cell] > 0) Put(cell, givens[cell]);
    }

    /// <summary>How often each kind of step was needed, or null when these steps do not solve the board.</summary>
    public static int[]? Steps(ReadOnlySpan<int> givens) => Run(new(givens));

    /// <summary>The solved board, or null.</summary>
    public static int[]? Solve(ReadOnlySpan<int> givens)
    {
        var logic = new SudokuLogic(givens);
        return Run(logic) is null ? null : Array.ConvertAll(logic.marks, BitOperations.TrailingZeroCount);
    }

    private static int[]? Run(SudokuLogic logic)
    {
        var count = new int[Enum.GetValues<Step>().Length];
        while (logic.left > 0)
        {
            var kind = 0;
            while (kind < count.Length && !logic.Take((Step)kind)) kind++;
            if (kind == count.Length) return null;
            count[kind]++;
        }
        return count;
    }

    private bool Take(Step step) => step switch
    {
        Step.Single => Single(),
        Step.Locked => Locked(),
        Step.Pair => Group(2),
        Step.Triple => Group(3),
        Step.XWing => Fish(2),
        Step.YWing => Wing(2),
        Step.Swordfish => Fish(3),
        Step.XyzWing => Wing(3),
        _ => Colours()
    };

    private void Put(int cell, int digit)
    {
        set[cell] = true;
        marks[cell] = 1 << digit;
        left--;
        foreach (var peer in Peers[cell]) if (!set[peer]) marks[peer] &= ~(1 << digit);
    }

    private bool Drop(int cell, int mask)
    {
        if (set[cell] || (marks[cell] & mask) == 0) return false;
        marks[cell] &= ~mask;
        return true;
    }

    private static int Size(int mask) => BitOperations.PopCount((uint)mask);
    private bool Has(int cell, int digit) => !set[cell] && (marks[cell] & 1 << digit) != 0;

    // The only number for a square, or the only square for a number.
    private bool Single()
    {
        foreach (var house in Houses)
            for (var digit = 1; digit <= 9; digit++)
            {
                var (at, more) = (-1, false);
                foreach (var cell in house) if (Has(cell, digit)) { more = at >= 0; at = cell; if (more) break; }
                if (at >= 0 && !more) { Put(at, digit); return true; }
            }
        for (var cell = 0; cell < Sudoku.Cells; cell++)
            if (!set[cell] && Size(marks[cell]) == 1) { Put(cell, BitOperations.TrailingZeroCount(marks[cell])); return true; }
        return false;
    }

    // Every place for a number in one house lies in a second one, so the rest of that one cannot have it.
    private bool Locked()
    {
        for (var from = 0; from < 27; from++)
            for (var digit = 1; digit <= 9; digit++)
                for (var to = from < 18 ? 18 : 0; to < (from < 18 ? 27 : 18); to++)
                {
                    var (any, inside) = (false, true);
                    foreach (var cell in Houses[from]) if (Has(cell, digit)) { any = true; if (!SudokuLesson.InHouse(cell, to)) { inside = false; break; } }
                    if (!any || !inside) continue;
                    var gone = false;
                    foreach (var cell in Houses[to]) if (!SudokuLesson.InHouse(cell, from)) gone |= Drop(cell, 1 << digit);
                    if (gone) return true;
                }
        return false;
    }

    // Two or three squares that share as many numbers, or two or three numbers that share as many squares.
    private bool Group(int size)
    {
        foreach (var house in Houses)
        {
            var open = house.Where(cell => !set[cell]).ToArray();
            for (var pick = 1; pick < 1 << open.Length; pick++)
            {
                if (Size(pick) != size && Size(pick) != open.Length - size) continue;
                var (inside, outside) = (0, 0);
                for (var i = 0; i < open.Length; i++) if ((pick >> i & 1) != 0) inside |= marks[open[i]]; else outside |= marks[open[i]];
                if (Size(inside) != Size(pick) || (inside & outside) == 0) continue;
                for (var i = 0; i < open.Length; i++) if ((pick >> i & 1) == 0) Drop(open[i], inside);
                return true;
            }
        }
        return false;
    }

    // A number that has the same two (X-wing) or three (swordfish) columns in as many rows, or the other way round.
    private bool Fish(int size)
    {
        Span<int> lines = stackalloc int[9];
        for (var digit = 1; digit <= 9; digit++)
            for (var turned = 0; turned < 2; turned++)
            {
                for (var line = 0; line < 9; line++)
                {
                    lines[line] = 0;
                    for (var at = 0; at < 9; at++) if (Has(turned == 0 ? line * 9 + at : at * 9 + line, digit)) lines[line] |= 1 << at;
                }
                for (var pick = 1; pick < 512; pick++)
                {
                    if (Size(pick) != size) continue;
                    var (across, usable) = (0, true);
                    for (var line = 0; line < 9; line++) if ((pick >> line & 1) != 0) { across |= lines[line]; usable &= lines[line] != 0; }
                    if (!usable || Size(across) != size) continue;
                    var gone = false;
                    for (var line = 0; line < 9; line++)
                        for (var at = 0; at < 9; at++)
                            if ((pick >> line & 1) == 0 && (across >> at & 1) != 0) gone |= Drop(turned == 0 ? line * 9 + at : at * 9 + line, 1 << digit);
                    if (gone) return true;
                }
            }
        return false;
    }

    // Y-wing: a square with two numbers and two such squares beside it. XYZ-wing: the first square has all three numbers.
    private bool Wing(int size)
    {
        for (var hub = 0; hub < Sudoku.Cells; hub++)
        {
            if (set[hub] || Size(marks[hub]) != size) continue;
            var arms = Peers[hub].Where(cell => !set[cell] && Size(marks[cell]) == 2 && Size(marks[cell] & marks[hub]) == size - 1).ToArray();
            for (var i = 0; i < arms.Length; i++)
                for (var j = i + 1; j < arms.Length; j++)
                {
                    var (one, two) = (marks[arms[i]], marks[arms[j]]);
                    var both = one & two;
                    if (one == two || Size(both) != 1 || Size(one | two | marks[hub]) != 3 || size == 2 && (both & marks[hub]) != 0) continue;
                    var gone = false;
                    foreach (var cell in Peers[arms[i]])
                        if (cell != hub && Near[cell * Sudoku.Cells + arms[j]] && (size == 2 || Near[cell * Sudoku.Cells + hub])) gone |= Drop(cell, both);
                    if (gone) return true;
                }
        }
        return false;
    }

    // One number, coloured in turns along the houses with two places left for it: one colour is all true, the other all false.
    private bool Colours()
    {
        Span<int> colour = stackalloc int[Sudoku.Cells];
        for (var digit = 1; digit <= 9; digit++)
        {
            colour.Clear();
            for (var start = 0; start < Sudoku.Cells; start++)
            {
                if (!Has(start, digit) || colour[start] != 0) continue;
                var chain = new List<int> { start };
                colour[start] = 1;
                for (var next = 0; next < chain.Count; next++)
                    foreach (var house in Houses)
                    {
                        if (!house.Contains(chain[next])) continue;
                        var places = house.Where(cell => Has(cell, digit)).ToArray();
                        if (places.Length != 2) continue;
                        var other = places[0] == chain[next] ? places[1] : places[0];
                        if (colour[other] != 0) continue;
                        colour[other] = -colour[chain[next]];
                        chain.Add(other);
                    }
                if (chain.Count < 3) continue;
                var gone = false;
                // Two of one colour in a house: that colour is the false one.
                foreach (var one in chain)
                    foreach (var other in chain)
                        if (one < other && colour[one] == colour[other] && Near[one * Sudoku.Cells + other])
                        {
                            var wrong = colour[one];
                            foreach (var cell in chain) if (colour[cell] == wrong) gone |= Drop(cell, 1 << digit);
                            return gone;
                        }
                for (var cell = 0; cell < Sudoku.Cells; cell++)
                {
                    if (!Has(cell, digit) || chain.Contains(cell)) continue;
                    var (light, dark) = (false, false);
                    foreach (var link in chain) if (Near[link * Sudoku.Cells + cell]) { light |= colour[link] > 0; dark |= colour[link] < 0; }
                    if (light && dark) gone |= Drop(cell, 1 << digit);
                }
                if (gone) return true;
            }
        }
        return false;
    }
}
