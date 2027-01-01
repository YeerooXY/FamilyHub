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
        // One daily puzzle per level (owner, 21 Dec 2026); seeds from before keep their weekday level.
        var levels = Enum.GetValues<SudokuLevel>().Select(level => Sudoku.Daily(day, level)).ToList();
        Check(levels.Select(puzzle => puzzle.Seed).Distinct().Count() == 4 && levels.Select((puzzle, at) => puzzle.Level == (SudokuLevel)at).All(same => same),
            "Each day has a puzzle at every level");
        Check(levels[1].Seed == "daily-2026-12-07-medium" && Shapes.TryParseDaily(levels[1].Seed, out var parsed) && parsed == day
            && !Shapes.IsWeekdayDaily(levels[1].Seed, out _) && !Shapes.TryParseDaily("daily-2026-12-07-extreme", out _), "A level's daily seed reads back its day");
        Check(Sudoku.FromSeed(daily.Seed, daily.Level) == daily && Sudoku.FromSeed(levels[2].Seed, SudokuLevel.Hard).Givens == levels[2].Givens,
            "Old and new daily seeds rebuild their puzzles");
        Check(DailyStreaks.Of([levels[0].Seed, levels[2].Seed, Sudoku.DailySeed(day.AddDays(-1))], day) is { Days: 2, Current: 2 },
            "Several dailies on one day count as one streak day");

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
                Check(level switch { SudokuLevel.Easy => clues is 39 or 40, SudokuLevel.Medium => clues is 31 or 32, SudokuLevel.Impossible => clues is >= 17 and <= 30, _ => clues is >= 24 and <= 31 },
                    $"{level} has {clues} clues");
            }
        }
        var grid = "534678912672195348198342567859761423426853791713924856961537284287419635345286179";
        Check(!Sudoku.Conflicts(grid).Contains(true), "A solved grid has no conflicts");
        var broken = "5" + "5" + grid[2..];
        var one = grid.ToCharArray(); one[8] = one[72] = one[10] = '0';
        Check(Sudoku.FilledAround(grid, 40) == 3 && Sudoku.FilledAround(one, 0) == 0, "A full board fills all three around a cell, and a gap in each fills none");
        one[8] = grid[8];
        Check(Sudoku.FilledAround(one, 0) == 1, "A full row counts once");
        one[72] = grid[72];
        Check(Sudoku.FilledAround(one, 0) == 2, "A full row and column count as two");
        Check(Sudoku.FilledAround(broken, 1) == 0 && Sudoku.FilledAround(broken, 8) == 2, "A repeated number leaves out its row, column and box, and no others");
        var possible = new string('0', 81).ToCharArray(); grid.AsSpan(0, 9).CopyTo(possible); (possible[0], possible[8]) = (possible[8], possible[0]);
        Check(Sudoku.FilledAround(possible, 0) == 1, "A full row without repeats counts, also when it is not the solution");
        Check(Sudoku.Conflicts(broken)[0] && Sudoku.Conflicts(broken)[1], "Two fives in one row both conflict");
        Check(Sudoku.ArePeers(0, 80) == false && Sudoku.ArePeers(0, 20) && Sudoku.Peers(40).Count() == 20, "Each cell has 20 peers");

        // A number gives its covered notes back when it is erased, in its own square and around it.
        var board = new string('0', 81).ToCharArray(); var marked = new int[81]; var covered = new SudokuCovered();
        void Do(List<(int Cell, char Value, int Notes)> changes) { foreach (var (at, value, left) in changes) (board[at], marked[at]) = (value, left); }
        int Bits(params int[] numbers) => numbers.Sum(number => 1 << number);
        (marked[0], marked[1], marked[9], marked[80]) = (Bits(1, 5, 7), Bits(5, 6), Bits(5), Bits(5));
        var first = covered.Write(board, marked, 0, '5', Sudoku.Unsure);
        Check(first[0] == (0, '5', Sudoku.Unsure) && first.Count == 3, "Writing a number changes its square first, then the notes around it");
        Do(first);
        Check(marked[1] == Bits(6) && marked[9] == 0 && marked[80] == Bits(5), "A written number leaves the notes around it, and no others");
        Do(covered.Erase(board, marked, 0));
        Check(board[0] == '0' && marked[0] == Bits(1, 5, 7) && marked[1] == Bits(5, 6) && marked[9] == Bits(5), "Erasing a number brings back every note it covered");
        Do(covered.Write(board, marked, 0, '5', 0)); Do(covered.Write(board, marked, 0, '6', 0));
        Check(marked[1] == Bits(5) && marked[9] == Bits(5), "Another number in the same square gives back the notes of the first and takes its own");
        covered = new(System.Text.Json.JsonSerializer.Deserialize<Dictionary<int, int[]>>(System.Text.Json.JsonSerializer.Serialize(covered.Kept)));
        Do(covered.Erase(board, marked, 0));
        Check(marked[0] == Bits(1, 5, 7) && marked[1] == Bits(5, 6), "The first notes come back after two numbers and a saved game");
        Do(covered.Write(board, marked, 0, '5', 0)); Do(covered.Write(board, marked, 2, '7', 0)); Do(covered.Write(board, marked, 10, '5', 0)); Do(covered.Erase(board, marked, 0));
        Check(marked[0] == Bits(1) && marked[1] == Bits(6) && marked[9] == 0, "Notes that became impossible in the meantime stay away");
        Do(covered.Erase(board, marked, 0));
        Check(marked[0] == 0 && board[0] == '0', "Erasing once more takes the notes away");

        marked[20] = Bits(3, 7); Do(covered.Write(board, marked, 20, '4', 0)); Do(covered.Erase(board, marked, 20));
        Check(marked[20] == Bits(3, 7), "A note that was impossible when it was written comes back as it was");

        // Play tracking: the order rows, columns and boxes are finished in, and the saved result.
        var solution = Sudoku.Generate("play-check", SudokuLevel.Easy).Solution;
        var partial = solution.ToCharArray();
        foreach (var cell in Enumerable.Range(0, 81).Where(c => c % 9 != 0 || c < 9)) partial[cell] = '0';   // everything empty except column 1 below row 1... then fill row 1 below
        Array.Fill(partial, '0');
        var play = new SudokuPlay();
        for (var c = 0; c < 9; c++) { partial[c] = solution[c]; play.Placed(partial, c, false); }
        Check(play.UnitOrder == "r1", "Finishing row 1 alone is logged as r1, got " + play.UnitOrder);
        for (var r = 1; r < 9; r++) { partial[r * 9] = solution[r * 9]; play.Placed(partial, r * 9, r == 4); }
        Check(play.UnitOrder == "r1 c1" && play.Moves == 17 && play.Mistakes == 1, "Column 1 follows as c1: " + play.UnitOrder);
        play.Placed(partial, 0, false);
        Check(play.UnitOrder == "r1 c1", "A unit is logged once");
        play.Undone(); play.NoteToggled(); play.NoteToggled();
        var again = SudokuPlay.Restore(play.Moves, play.Mistakes, play.Undos, play.NoteToggles, play.UnitOrder);
        Check(again.UnitOrder == play.UnitOrder && again.Undos == 1 && again.NoteToggles == 2, "A saved game restores its play record");
        var full = SudokuPlay.CompleteUnits(solution).ToList();
        Check(full.Count == 27, "A solved grid completes all 27 units");
        var together = new SudokuPlay();
        together.Placed(solution, 80, false);
        Check(together.UnitOrder.Split(' ').All(unit => char.IsUpper(unit[0])), "Units finished by one move are logged in capitals");
        var pending = play.Result(Sudoku.Generate("play-check", SudokuLevel.Easy), false, 123456, DateTimeOffset.FromUnixTimeSeconds(1_800_000_000));
        Check(pending.Kind == "sudoku" && pending.Id.Length == 32 && pending.Id == play.Result(Sudoku.Generate("play-check", SudokuLevel.Easy), false, 99, DateTimeOffset.UtcNow).Id, "One id per puzzle");

        // Statistics from saved results.
        SudokuResult Result(string seed, SudokuLevel level, bool isDaily, long ms, string order, int mistakes = 0, int notes = 0, int undos = 0) =>
            new(seed, level, isDaily, ms, 50, mistakes, undos, notes, order, DateTimeOffset.UnixEpoch);
        var today = new DateOnly(2026, 12, 10);
        var stats = SudokuStatistics.From([
            Result("daily-2026-12-10", SudokuLevel.Medium, true, 300000, "r2 c1 b4", 1, 5, 2),
            Result("daily-2026-12-09", SudokuLevel.Medium, true, 280000, "r1 b2", 0, 0, 0),
            Result("daily-2026-12-07", SudokuLevel.Easy, true, 200000, "c3 r1", 2, 3, 0),
            Result("abcdefgh12345678", SudokuLevel.Hard, false, 900000, "R1 B1 r4", 3, 0, 1),
            Result("abcdefgh12345678", SudokuLevel.Hard, false, 1100000, "c1", 0, 0, 0)], today);
        Check(stats.Solved == 4, "The same puzzle counts once");
        Check(stats.DailyDays == 3 && stats.CurrentStreak == 2 && stats.LongestStreak == 2, "Streak: 10th and 9th solved, the 8th missed");
        Check(stats.Levels.Single(level => level.Level == SudokuLevel.Hard).BestMs == 900000, "Best time keeps the faster of two results for one puzzle");
        Check(stats.FastestMs == 200000 && stats.Levels.Single(level => level.Level == SudokuLevel.Medium).AverageMs == 290000, "Fastest and average times");
        Check(stats.Style.Rows == 3 && stats.Style.Columns == 1 && stats.Style.Boxes == 0, "First units: capitals (simultaneous) are ignored, got " + stats.Style);
        Check(stats.Style.Favourite == "row", "Rows are favoured at 75 percent");
        Check(SudokuStatistics.From([], today).Style.Favourite is null && SudokuStatistics.From([], today).Solved == 0, "No results means no style");
        Check(SudokuStatistics.From([Result("daily-2026-12-08", SudokuLevel.Easy, true, 1000, "r1")], today).CurrentStreak == 0, "A streak ends when a day is missed");
        // Impossible: every board of the list has one solution and needs the hard steps, and a shuffled one keeps both.
        Check(SudokuImpossible.All.Count == 2000 && SudokuImpossible.All.Distinct().Count() == 2000, "The list of impossible boards");
        for (var i = 0; i < 2000; i++)
            Check(Sudoku.CountSolutions(Numbers(SudokuImpossible.All[i]), 2) == 1 && SudokuLogic.Steps(Numbers(SudokuImpossible.All[i])) is { } steps && SudokuImpossible.Fits(steps), "Impossible board " + i);
        for (var i = 0; i < 200; i++)
        {
            var made = Sudoku.FromSeed(i < 100 ? Shapes.DailySeed(new DateOnly(2026, 12, 29).AddDays(i), "impossible") : "impossible-" + i, SudokuLevel.Impossible);
            Check(made.Level == SudokuLevel.Impossible && made.Givens.Count(digit => digit != '0') is >= 17 and <= 30 && made.Givens.Zip(made.Solution).All(pair => pair.First == '0' || pair.First == pair.Second)
                && !Sudoku.Conflicts(made.Solution).Any(wrong => wrong) && Sudoku.CountSolutions(Numbers(made.Givens), 2) == 1, made.Seed + " is a Sudoku");
            Check(SudokuLogic.Steps(Numbers(made.Givens)) is { } needed && needed[(int)SudokuLogic.Step.XWing..].Sum() > 0, made.Seed + " needs a hard step and no guess");
        }
        static int[] Numbers(string board) => [.. board.Select(digit => digit - '0')];
        return checks;
    }
}
