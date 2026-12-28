using System.Collections.Concurrent;
using FamilyHub.Client.Core;

// Finds the boards that take too long to find on a phone and writes the lists in FamilyHub.Client.Core/Data (29 Dec 2026):
// dotnet run -c Release --project clients/FamilyHub.Client.Core.Tests -- make-boards FOLDER
internal static class BoardMaker
{
    private const int Count = 2000;

    public static void Run(string folder)
    {
        Directory.CreateDirectory(folder);
        File.WriteAllText(Path.Combine(folder, "sudoku-impossible.txt"), string.Join("\n", Many("sudoku", Sudoku)) + "\n");
        File.WriteAllText(Path.Combine(folder, "shapes-seven.txt"), string.Join("\n", Many("shapes", Seven)) + "\n");
    }

    // Half of the processors, so the computer stays usable.
    private static List<string> Many(string name, Func<SeededRandom, string?> make)
    {
        var found = new ConcurrentDictionary<int, string>();
        Parallel.For(0, Count, new ParallelOptions { MaxDegreeOfParallelism = Math.Max(1, Environment.ProcessorCount / 2) }, number =>
        {
            var random = new SeededRandom(number * 7919 + name.Length);
            string? board;
            do board = make(random); while (board is null);
            found[number] = board;
        });
        return [.. found.OrderBy(board => board.Key).Select(board => board.Value).Distinct()];
    }

    /// <summary>A Sudoku with no number to spare that needs the hard steps several times and never a guess.</summary>
    private static string? Sudoku(SeededRandom random)
    {
        var grid = new int[81];
        Fill(grid, 0, random);
        var order = Enumerable.Range(0, 81).ToArray();
        random.Shuffle(order);
        foreach (var cell in order)
        {
            var digit = grid[cell];
            grid[cell] = 0;
            if (FamilyHub.Client.Core.Sudoku.CountSolutions(grid, 2) > 1) grid[cell] = digit;
        }
        return SudokuLogic.Steps(grid) is { } steps && SudokuImpossible.Fits(steps) ? string.Concat(grid) : null;
    }

    private static bool Fill(int[] grid, int cell, SeededRandom random)
    {
        if (cell == 81) return true;
        var mask = FamilyHub.Client.Core.Sudoku.Candidates(grid, cell);
        int[] digits = [1, 2, 3, 4, 5, 6, 7, 8, 9];
        random.Shuffle(digits);
        foreach (var digit in digits)
        {
            if ((mask & 1 << digit) == 0) continue;
            grid[cell] = digit;
            if (Fill(grid, cell + 1, random)) return true;
        }
        grid[cell] = 0;
        return false;
    }

    /// <summary>A Shapes board of seven by seven with nine pieces, one or two rings and one solution, as a line of Data/shapes-seven.txt.</summary>
    private static string? Seven(SeededRandom random)
    {
        const int side = 7;
        var rings = 1 + random.Next(2);
        var special = new List<Square>();
        for (var all = rings + 1 + random.Next(3); special.Count < all;)
        {
            var cell = new Square(random.Next(side), random.Next(side));
            if (special.All(other => Apart(other, cell) > 1)) special.Add(cell);
        }
        if (Shapes.Cut(side, side, 4, 6, special, random) is not { Count: 9 } regions || regions.Select(Shapes.Canonical).Distinct().Count() != 9) return null;
        var dots = new Dictionary<int, Square>();
        foreach (var ring in special.Take(rings))
        {
            var near = Shapes.Neighbours(ring, side, side).Select(cell => (Cell: cell, Piece: regions.FindIndex(region => region.Contains(cell))))
                .Where(next => next.Piece >= 0 && !dots.ContainsKey(next.Piece)).DistinctBy(next => next.Piece).ToList();
            if (near.Count < 2) return null;
            random.Shuffle(near);
            dots[near[0].Piece] = near[0].Cell;
            dots[near[1].Piece] = near[1].Cell;
        }
        // A dot next to both rings would fit either.
        if (dots.Values.Any(dot => special.Take(rings).Count(ring => Apart(ring, dot) == 1) > 1)) return null;
        var line = Enumerable.Repeat('#', side * side).ToArray();
        foreach (var ring in special.Take(rings)) line[ring.Row * side + ring.Column] = 'o';
        for (var piece = 0; piece < regions.Count; piece++)
            foreach (var cell in regions[piece]) line[cell.Row * side + cell.Column] = (char)((dots.GetValueOrDefault(piece, new(-1, -1)) == cell ? 'A' : 'a') + piece);
        var board = new string(line);
        return ShapesSolver.Solutions(ShapesHard.Board("maker", ShapesLevel.Hard, board, side, 0), 2).Count == 1 ? board : null;
    }

    private static int Apart(Square one, Square other) => Math.Abs(one.Row - other.Row) + Math.Abs(one.Column - other.Column);
}
