using System.Collections.Concurrent;
using FamilyHub.Client.Core;

// Finds the boards that take too long to find on a phone and writes the lists in FamilyHub.Client.Core/Data (29 Dec 2026):
// dotnet run -c Release --project clients/FamilyHub.Client.Core.Tests -- make-boards FOLDER [LIST] [COUNT]
internal static class BoardMaker
{
    public static void Run(string folder, string? only, int count)
    {
        Directory.CreateDirectory(folder);
        var lists = new (string File, Func<SeededRandom, string?> Make)[]
        {
            ("sudoku-impossible", Sudoku), ("shapes-seven", Seven),
            ("topple-hard", random => ToppleHard.Make(ToppleLevel.Hard, random)), ("topple-impossible", random => ToppleHard.Make(ToppleLevel.Impossible, random))
        };
        if (only is null or "shapes-eight")
        {
            // Finding large boards from nothing takes far too long, so they come from the large ones of December, last ones first.
            var large = ShapesHard.Large.Reverse().Take(count).ToList();
            var numbered = new string?[large.Count];
            Parallel.For(0, large.Count, Half, at => numbered[at] = Renumbered(large[at]));
            var made = numbered.OfType<string>().ToList();
            File.WriteAllText(Path.Combine(folder, "shapes-eight.txt"), string.Join("\n", made) + "\n");
            Console.WriteLine($"shapes-eight: {made.Count} boards of {large.Count}");
        }
        foreach (var (file, make) in lists)
        {
            if (only is not null && file != only) continue;
            var clock = System.Diagnostics.Stopwatch.StartNew();
            var made = Many(file, make, count);
            File.WriteAllText(Path.Combine(folder, file + ".txt"), string.Join("\n", made) + "\n");
            Console.WriteLine($"{file}: {made.Count} boards in {clock.Elapsed.TotalSeconds:0} s");
        }
    }

    // Half of the processors, so the computer stays usable.
    private static readonly ParallelOptions Half = new() { MaxDegreeOfParallelism = Math.Max(1, Environment.ProcessorCount / 2) };

    private static List<string> Many(string name, Func<SeededRandom, string?> make, int count)
    {
        var found = new ConcurrentDictionary<int, string>();
        Parallel.For(0, count, Half, number =>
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

    /// <summary>A Shapes board of seven by seven with nine pieces, a ring, two or three numbers, and one solution, which it has only
    /// because of its numbers. One line of its list.</summary>
    private static string? Seven(SeededRandom random)
    {
        const int rows = 7, columns = 7, pieces = 9, rings = 1;
        var numbers = 2 + random.Next(2);
        var special = new List<Square>();
        for (var all = rings + numbers + random.Next(2); special.Count < all;)
        {
            var cell = new Square(random.Next(rows), random.Next(columns));
            if (special.All(other => Apart(other, cell) > 1)) special.Add(cell);
        }
        if (Shapes.Cut(rows, columns, 4, 6, special, random) is not { } regions || regions.Count != pieces || regions.Select(Shapes.Canonical).Distinct().Count() != pieces) return null;
        int Piece(Square cell) => regions.FindIndex(region => region.Contains(cell));
        var dots = new Dictionary<int, Square>();
        foreach (var ring in special.Take(rings))
        {
            var near = Shapes.Neighbours(ring, rows, columns).Select(cell => (Cell: cell, Piece: Piece(cell)))
                .Where(next => next.Piece >= 0 && !dots.ContainsKey(next.Piece)).DistinctBy(next => next.Piece).ToList();
            if (near.Count < 2) return null;
            random.Shuffle(near);
            dots[near[0].Piece] = near[0].Cell;
            dots[near[1].Piece] = near[1].Cell;
        }
        // A dot next to both rings would fit either.
        if (dots.Values.Any(dot => special.Take(rings).Count(ring => Apart(ring, dot) == 1) > 1)) return null;
        var line = Enumerable.Repeat('#', rows * columns).ToArray();
        foreach (var ring in special.Take(rings)) line[ring.Row * columns + ring.Column] = 'o';
        for (var piece = 0; piece < regions.Count; piece++)
            foreach (var cell in regions[piece]) line[cell.Row * columns + cell.Column] = (char)((dots.GetValueOrDefault(piece, new(-1, -1)) == cell ? 'A' : 'a') + piece);
        var plain = new string(line);
        var board = WithNumbers(line, special.Skip(rings).Take(numbers).Select(cell => cell.Row * columns + cell.Column), columns);
        return Ways(board, columns) == 1 && Ways(plain, columns) > 1 ? board : null;
    }

    /// <summary>A large board with one of its rings turned into a barrier, and every barrier numbered; null when it does not need its numbers or has
    /// more than one solution with them.</summary>
    private static string? Renumbered(string large)
    {
        const int columns = ShapesHard.Columns;
        for (var ring = large.IndexOf('o'); ring >= 0; ring = large.IndexOf('o', ring + 1))
        {
            var line = large.ToCharArray();
            line[ring] = '#';
            foreach (var next in Shapes.Neighbours(new(ring / columns, ring % columns), ShapesHard.Rows, columns))
                line[next.Row * columns + next.Column] = char.ToLowerInvariant(line[next.Row * columns + next.Column]);
            var walls = Enumerable.Range(0, line.Length).Where(at => line[at] == '#').ToList();
            var plain = new string(line);
            if (walls.Count < 2 || Ways(plain, columns) < 2) continue;
            var board = WithNumbers(line, walls, columns);
            if (Ways(board, columns) == 1) return board;
        }
        return null;
    }

    // The number of a barrier is how many different pieces touch it in the solution.
    private static string WithNumbers(char[] line, IEnumerable<int> walls, int columns)
    {
        var made = (char[])line.Clone();
        foreach (var at in walls)
            made[at] = (char)('0' + Shapes.Neighbours(new(at / columns, at % columns), line.Length / columns, columns).Select(cell => char.ToLowerInvariant(line[cell.Row * columns + cell.Column]))
                .Where(sign => sign is not 'o' && char.IsAsciiLetter(sign)).Distinct().Count());
        return new(made);
    }

    private static int Ways(string line, int columns) => ShapesSolver.Solutions(ShapesHard.Board("maker", ShapesLevel.Hard, line, columns, 0), 2).Count;

    /// <summary>Prints boards for the lessons on falling tiles and on numbers, a few for each of the four sizes.</summary>
    public static void Lessons()
    {
        var random = new SeededRandom(29);
        foreach (var (rows, columns, fewest, most, falling) in new[] { (4, 4, 4, 9, 1), (5, 4, 6, 11, 2), (5, 5, 8, 13, 2), (6, 6, 11, 16, 3) })
            for (var found = 0; found < 4;)
            {
                var floor = Enumerable.Range(0, rows).Select(_ => Enumerable.Range(0, columns).Select(_ => random.Next(4) == 0 ? '.' : '#').ToArray()).ToArray();
                for (var i = 0; i < falling; i++) floor[random.Next(rows)][random.Next(columns)] = 'v';
                floor[random.Next(rows)][random.Next(columns)] = 'X';
                var start = new ToppleState(random.Next(rows), random.Next(columns), ToppleLie.Upright);
                if (floor[start.Row][start.Column] != '#' || !floor.Any(row => row.Contains('X'))) continue;
                var board = new ToppleBoard("lesson", ToppleLevel.Easy, [.. floor.Select(row => new string(row))], start, 0);
                int? With(char kind) => Topple.Solve(board with { Floor = [.. board.Floor.Select(row => row.Replace('v', kind))] }, start)?.Count;
                if (With('v') is not { } best || best < fewest || best > most || With('.') is not null || With('#') >= best) continue;
                Console.WriteLine($"{best} moves: {string.Join('/', board.Floor)}|{start.Row},{start.Column}");
                found++;
            }
        foreach (var (rows, columns, pieces, walls) in new[] { (4, 4, 3, 1), (4, 5, 4, 2), (5, 5, 5, 2), (5, 5, 5, 2) })
            for (var found = 0; found < 4;)
            {
                var special = new List<Square>();
                while (special.Count < walls) if (new Square(random.Next(rows), random.Next(columns)) is var cell && !special.Contains(cell)) special.Add(cell);
                if (Shapes.Cut(rows, columns, 3, 6, special, random) is not { } regions || regions.Count != pieces || regions.Select(Shapes.Canonical).Distinct().Count() != pieces) continue;
                var line = Enumerable.Repeat('#', rows * columns).ToArray();
                // The strategy's piece is A: the one around a 1, or one of those around a 4.
                for (var piece = 0; piece < pieces; piece++) foreach (var cell in regions[piece]) line[cell.Row * columns + cell.Column] = (char)('a' + piece);
                var plain = new string(line);
                var board = WithNumbers(line, special.Select(cell => cell.Row * columns + cell.Column), columns);
                if (board.IndexOfAny(['1', '4']) is var key && key < 0 || Ways(board, columns) != 1 || Ways(plain, columns) < 2) continue;
                var first = Shapes.Neighbours(new(key / columns, key % columns), rows, columns).Select(cell => board[cell.Row * columns + cell.Column]).First(char.IsAsciiLetter);
                var named = new string([.. board.Select(sign => sign == first ? 'A' : sign == 'a' ? char.ToUpperInvariant(first) : char.ToUpperInvariant(sign))]);
                Console.WriteLine($"{Ways(plain, columns)}+ ways: {string.Join('/', named.Chunk(columns).Select(row => new string(row)))}|{string.Concat(Enumerable.Range(0, pieces).Select(_ => random.Next(8)))}|");
                found++;
            }
    }

    private static int Apart(Square one, Square other) => Math.Abs(one.Row - other.Row) + Math.Abs(one.Column - other.Column);
}
