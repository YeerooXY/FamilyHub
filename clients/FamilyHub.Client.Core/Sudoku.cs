namespace FamilyHub.Client.Core;

public enum SudokuLevel { Easy, Medium, Hard, Impossible }

// A puzzle as two 81-character strings: the givens with '0' for an empty cell, and the solution.
public sealed record SudokuPuzzle(string Givens, string Solution, SudokuLevel Level, string Seed);

// Rules, a solution counter and a seeded generator. The same seed always makes the same puzzle on every device,
// so the whole family gets one daily grid without a server round trip.
public static class Sudoku
{
    public const int Side = 9, Cells = 81;
    /// <summary>Kept in a filled square's notes: its writer is not sure of the number (owner, 1 Jan 2027).</summary>
    public const int Unsure = 1;

    // Clues left on the board. Fewer clues need more deduction.
    private static int Clues(SudokuLevel level) => level switch { SudokuLevel.Easy => 40, SudokuLevel.Medium => 32, _ => 26 };

    public static bool ArePeers(int a, int b) => a != b &&
        (a / Side == b / Side || a % Side == b % Side || (a / 27 == b / 27 && a % Side / 3 == b % Side / 3));

    public static IEnumerable<int> Peers(int cell) => Enumerable.Range(0, Cells).Where(other => ArePeers(cell, other));

    // Cells whose digit repeats in a row, column or box.
    public static bool[] Conflicts(ReadOnlySpan<char> grid)
    {
        var conflicts = new bool[Cells];
        for (var a = 0; a < Cells; a++)
        {
            if (grid[a] == '0') continue;
            for (var b = a + 1; b < Cells; b++)
                if (grid[a] == grid[b] && ArePeers(a, b)) conflicts[a] = conflicts[b] = true;
        }
        return conflicts;
    }

    // How many of the row, column and box of a cell hold all nine numbers: 0 to 3. The solution plays no part, so nobody
    // learns from it that a possible number is the wrong one.
    public static int FilledAround(ReadOnlySpan<char> grid, int cell)
    {
        int row = 0, column = 0, box = 0;
        for (var at = 0; at < Cells; at++)
        {
            var bit = 1 << (grid[at] - '0');
            if (at / 9 == cell / 9) row |= bit;
            if (at % 9 == cell % 9) column |= bit;
            if (at / 27 == cell / 27 && at % 9 / 3 == cell % 9 / 3) box |= bit;
        }
        const int all = 0b11_1111_1110;
        return ((row & all) == all ? 1 : 0) + ((column & all) == all ? 1 : 0) + ((box & all) == all ? 1 : 0);
    }

    public static bool IsSolved(string grid, string solution) => grid == solution;

    public static string DailySeed(DateOnly day) => "daily-" + day.ToString("yyyy-MM-dd");

    // Monday is easy, the middle of the week medium, the weekend hard.
    public static SudokuLevel DailyLevel(DateOnly day) => day.DayOfWeek switch
    {
        DayOfWeek.Monday or DayOfWeek.Tuesday => SudokuLevel.Easy,
        DayOfWeek.Saturday or DayOfWeek.Sunday => SudokuLevel.Hard,
        _ => SudokuLevel.Medium
    };

    public static SudokuPuzzle Daily(DateOnly day) => Generate(DailySeed(day), DailyLevel(day));

    /// <summary>Today's puzzle at one level: every day has an easy, a medium and a hard one (owner, 21 Dec 2026).</summary>
    public static SudokuPuzzle Daily(DateOnly day, SudokuLevel level) => Generate(Shapes.DailySeed(day, level.ToString()), level);

    /// <summary>The puzzle a seed and level make, daily or not.</summary>
    public static SudokuPuzzle FromSeed(string seed, SudokuLevel level) => Shapes.IsWeekdayDaily(seed, out var day) ? Daily(day) : Generate(seed, level);

    public static SudokuPuzzle Generate(string seed, SudokuLevel level)
    {
        if (level == SudokuLevel.Impossible) return SudokuImpossible.Make(seed);
        var random = new Random(StableHash(seed + ":" + level));
        var grid = new int[Cells];
        Fill(grid, 0, random);
        var solution = string.Concat(grid);

        // Remove cells in symmetric pairs while exactly one solution remains.
        var order = Enumerable.Range(0, Cells / 2 + 1).OrderBy(_ => random.Next()).ToArray();
        var clues = Cells;
        foreach (var cell in order)
        {
            if (clues <= Clues(level)) break;
            var mirror = Cells - 1 - cell;
            var (first, second) = (grid[cell], grid[mirror]);
            grid[cell] = grid[mirror] = 0;
            if (CountSolutions(grid, 2) == 1) clues -= cell == mirror ? 1 : 2;
            else (grid[cell], grid[mirror]) = (first, second);
        }
        return new(string.Concat(grid), solution, level, seed);
    }

    // Stops counting at the limit, so checking uniqueness only needs to find a second solution.
    public static int CountSolutions(int[] grid, int limit)
    {
        var best = -1; var bestMask = 0; var fewest = 10;
        for (var cell = 0; cell < Cells; cell++)
        {
            if (grid[cell] != 0) continue;
            var mask = Candidates(grid, cell);
            var count = System.Numerics.BitOperations.PopCount((uint)mask);
            if (count == 0) return 0;
            if (count < fewest) { best = cell; bestMask = mask; fewest = count; if (count == 1) break; }
        }
        if (best < 0) return 1;
        var found = 0;
        for (var digit = 1; digit <= Side && found < limit; digit++)
        {
            if ((bestMask & 1 << digit) == 0) continue;
            grid[best] = digit;
            found += CountSolutions(grid, limit - found);
        }
        grid[best] = 0;
        return found;
    }

    internal static int Candidates(int[] grid, int cell)
    {
        var mask = 0b11_1111_1110;
        int row = cell / Side, column = cell % Side, boxRow = row / 3 * 3, boxColumn = column / 3 * 3;
        for (var i = 0; i < Side; i++)
        {
            mask &= ~(1 << grid[row * Side + i]);
            mask &= ~(1 << grid[i * Side + column]);
            mask &= ~(1 << grid[(boxRow + i / 3) * Side + boxColumn + i % 3]);
        }
        return mask;
    }

    private static bool Fill(int[] grid, int cell, Random random)
    {
        if (cell == Cells) return true;
        var mask = Candidates(grid, cell);
        foreach (var digit in Enumerable.Range(1, Side).OrderBy(_ => random.Next()))
        {
            if ((mask & 1 << digit) == 0) continue;
            grid[cell] = digit;
            if (Fill(grid, cell + 1, random)) return true;
        }
        grid[cell] = 0;
        return false;
    }

    // string.GetHashCode changes between runs, so seeds use FNV-1a.
    private static int StableHash(string text)
    {
        var hash = 2166136261u;
        foreach (var letter in text) hash = (hash ^ letter) * 16777619u;
        return (int)(hash & 0x7fffffff);
    }
}
