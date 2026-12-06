using FamilyHub.Client.Core;

internal static class SudokuChecks
{
    public static int Run()
    {
        var checks = 0;
        void Check(bool value, string message) { if (!value) throw new Exception(message); checks++; }

        var day = new DateOnly(2026, 12, 7);
        var daily = Sudoku.Daily(day);
        Check(daily == Sudoku.Daily(day), "The same day makes the same puzzle");
        Check(daily.Givens != Sudoku.Daily(day.AddDays(1)).Givens, "Each day has a new puzzle");
        Check(daily.Level == SudokuLevel.Easy && Sudoku.DailyLevel(new DateOnly(2026, 12, 12)) == SudokuLevel.Hard, "Monday is easy and Saturday hard");

        foreach (var level in Enum.GetValues<SudokuLevel>())
        {
            for (var seed = 0; seed < 4; seed++)
            {
                var puzzle = Sudoku.Generate("check-" + seed, level);
                Check(puzzle.Givens.Length == 81 && puzzle.Solution.Length == 81, "Both grids have 81 cells");
                Check(!puzzle.Solution.Contains('0') && !Sudoku.Conflicts(puzzle.Solution).Contains(true), "The solution is a valid grid");
                Check(Enumerable.Range(0, 81).All(i => puzzle.Givens[i] == '0' || puzzle.Givens[i] == puzzle.Solution[i]), "Every given matches the solution");
                Check(Sudoku.CountSolutions(puzzle.Givens.Select(c => c - '0').ToArray(), 2) == 1, "The puzzle has exactly one solution");
                var clues = puzzle.Givens.Count(c => c != '0');
                Check(level switch { SudokuLevel.Easy => clues is 39 or 40, SudokuLevel.Medium => clues is 31 or 32, _ => clues is >= 24 and <= 31 },
                    $"{level} has {clues} clues");
            }
        }
        var grid = "534678912672195348198342567859761423426853791713924856961537284287419635345286179";
        Check(!Sudoku.Conflicts(grid).Contains(true), "A solved grid has no conflicts");
        var broken = "5" + "5" + grid[2..];
        Check(Sudoku.Conflicts(broken)[0] && Sudoku.Conflicts(broken)[1], "Two fives in one row both conflict");
        Check(Sudoku.ArePeers(0, 80) == false && Sudoku.ArePeers(0, 20) && Sudoku.Peers(40).Count() == 20, "Each cell has 20 peers");
        return checks;
    }
}
