using System.Numerics;

namespace FamilyHub.Client.Core;

/// <summary>A Sudoku lesson board. The answer is either numbers for one square, or squares.</summary>
public sealed class SudokuLesson
{
    private readonly int[] marks;

    public SudokuLesson(string strategy, string board)
    {
        var parts = board.Split('|');
        Strategy = strategy;
        Givens = parts[0];
        House = int.Parse(parts[1]);
        Digits = [.. parts[2].Select(digit => digit - '0')];
        Cells = [.. parts[^1].Split(',').Select(int.Parse)];
        if (parts.Length > 4)
            Chains = [.. parts[3].Split(';').Select(chain => chain.Split(',').Select(link => link.Split('=')).Select(link => (int.Parse(link[0]), int.Parse(link[1]))).ToArray())];
        marks = [.. Enumerable.Range(0, Sudoku.Cells).Select(Fits)];
        Gone = FindGone();
        Because = FindBecause();
        Walk = SudokuWalk.For(this);
    }

    public string Strategy { get; }
    public string Givens { get; }
    /// <summary>The lit row (0 to 8), column (9 to 17) or box (18 to 26), or -1.</summary>
    public int House { get; }
    public IReadOnlyList<int> Digits { get; }
    /// <summary>The squares of the answer; with numbers asked, the one square they go in.</summary>
    public IReadOnlyList<int> Cells { get; }
    /// <summary>The two ways of a forcing chain, each from the same square to the answer.</summary>
    public IReadOnlyList<IReadOnlyList<(int Cell, int Digit)>> Chains { get; } = [];
    public bool AsksDigits => Strategy is "last-number" or "only-number" or "notes";
    /// <summary>What the strategy rules out: these numbers cannot be in these squares.</summary>
    public IReadOnlyList<(int Cell, int Digit)> Gone { get; }
    /// <summary>The squares that show why.</summary>
    public IReadOnlySet<int> Because { get; }

    /// <summary>The steps that explain the strategy on this board; empty where one sentence does.</summary>
    public IReadOnlyList<SudokuStep> Walk { get; }

    public static bool InHouse(int cell, int house) => house switch
    {
        < 0 => false,
        < 9 => cell / 9 == house,
        < 18 => cell % 9 == house - 9,
        _ => cell / 27 * 3 + cell % 9 / 3 == house - 18
    };

    /// <summary>The numbers an empty square can take, one bit each.</summary>
    public int Marks(int cell) => marks[cell];

    /// <summary>The numbers written small in a square: only those the strategy looks at.</summary>
    public int Notes(int cell) => Strategy switch
    {
        "pairs" or "hidden-pairs" or "triples" => InHouse(cell, House) ? marks[cell] : 0,
        "x-wing" => marks[cell] & 1 << Digits[0],
        "y-wing" or "forcing-chain" => BitOperations.PopCount((uint)marks[cell]) == 2 ? marks[cell] : 0,
        _ => 0
    };

    private int Fits(int cell)
    {
        if (Givens[cell] != '0') return 0;
        return Sudoku.Peers(cell).Aggregate(0b11_1111_1110, (mask, peer) => mask & ~(1 << Givens[peer] - '0'));
    }

    private List<(int, int)> FindGone()
    {
        var asked = Digits.Aggregate(0, (mask, digit) => mask | 1 << digit);
        IEnumerable<int> others = Enumerable.Range(0, Sudoku.Cells).Except(Cells);
        return Strategy switch
        {
            "pairs" or "triples" => Out(others.Where(cell => InHouse(cell, House)), asked),
            "hidden-pairs" => Out(Cells, ~asked),
            "locked" => Out(others.Where(cell => !InHouse(cell, House) && Line(Cells, cell)), asked),
            "x-wing" => Out(others.Where(cell => Cells.Any(corner => House == 0 ? corner % 9 == cell % 9 : corner / 9 == cell / 9)), asked),
            "y-wing" => Out(others.Where(cell => Sudoku.ArePeers(cell, Cells[1]) && Sudoku.ArePeers(cell, Cells[2])), asked),
            _ => []
        };
    }

    private static bool Line(IReadOnlyList<int> cells, int other) =>
        cells.All(cell => cell / 9 == cells[0] / 9) ? other / 9 == cells[0] / 9 : other % 9 == cells[0] % 9;

    private List<(int, int)> Out(IEnumerable<int> cells, int mask) =>
        [.. cells.SelectMany(cell => Enumerable.Range(1, 9).Where(digit => (marks[cell] & mask & 1 << digit) != 0).Select(digit => (cell, digit)))];

    private HashSet<int> FindBecause()
    {
        switch (Strategy)
        {
            case "last-number": return [.. Enumerable.Range(0, Sudoku.Cells).Where(cell => InHouse(cell, House) && !Cells.Contains(cell))];
            case "only-number": case "notes": return [.. Sudoku.Peers(Cells[0]).Where(cell => Givens[cell] != '0')];
            case "only-place": case "locked":
                // As few of the same number as block every other empty square.
                var open = Enumerable.Range(0, Sudoku.Cells).Where(cell => InHouse(cell, House) && Givens[cell] == '0' && !Cells.Contains(cell)).ToHashSet();
                var why = new HashSet<int>();
                while (open.Count > 0)
                {
                    var best = Enumerable.Range(0, Sudoku.Cells).Where(cell => Givens[cell] - '0' == Digits[0]).MaxBy(cell => open.Count(other => Sudoku.ArePeers(cell, other)));
                    if (!why.Add(best)) break;
                    open.RemoveWhere(cell => Sudoku.ArePeers(best, cell));
                }
                return why;
            case "forcing-chain": return [Chains[0][0].Cell];
            default: return [.. Cells];
        }
    }
}

public static partial class SudokuTraining
{
    public static SudokuLesson Lesson(TrainingStrategy strategy, int board) => new(strategy.Id, strategy.Boards[board]);
}
