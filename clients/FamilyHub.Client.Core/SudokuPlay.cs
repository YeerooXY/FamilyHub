using System.Security.Cryptography;
using System.Text;
using System.Text.Json;

namespace FamilyHub.Client.Core;

/// <summary>
/// How one puzzle was played: moves, mistakes, undos, note toggles and the order in which rows ("r"), columns ("c") and
/// boxes ("b") were finished, capitals when several units were finished by one move (a unit counts once it holds 1 to 9 without a repeat). The tracker is saved with the game so
/// leaving the screen does not reset it.
/// </summary>
public sealed class SudokuPlay
{
    readonly HashSet<string> logged = [];
    readonly List<string> order = [];
    public int Moves { get; private set; }
    public int Mistakes { get; private set; }
    public int Undos { get; private set; }
    public int NoteToggles { get; private set; }
    public string UnitOrder => string.Join(' ', order);

    public static SudokuPlay Restore(int moves, int mistakes, int undos, int noteToggles, string? unitOrder)
    {
        var play = new SudokuPlay { Moves = moves, Mistakes = mistakes, Undos = undos, NoteToggles = noteToggles };
        foreach (var unit in (unitOrder ?? "").Split(' ', StringSplitOptions.RemoveEmptyEntries)) if (play.logged.Add(unit)) play.order.Add(unit);
        return play;
    }

    public void Undone() => Undos++;
    public void NoteToggled() => NoteToggles++;

    /// <summary>Call after a digit is placed (noteOnly false) or erased. Logs units that are newly complete.</summary>
    public void Placed(ReadOnlySpan<char> grid, int cell, bool conflict)
    {
        Moves++;
        if (conflict) Mistakes++;
        var fresh = CompleteUnits(grid).Where(unit => !logged.Contains(unit.ToLowerInvariant()) && !logged.Contains(unit.ToUpperInvariant())).ToList();
        // A move that finishes several units at once says nothing about which kind the player chose, so those are logged in capitals.
        foreach (var unit in fresh)
        {
            var token = fresh.Count == 1 ? unit : unit.ToUpperInvariant();
            logged.Add(token); order.Add(token);
        }
    }

    /// <summary>Units ("r1".."r9", "c1".."c9", "b1".."b9") that hold the digits 1 to 9 exactly once.</summary>
    public static IEnumerable<string> CompleteUnits(ReadOnlySpan<char> grid)
    {
        var found = new List<string>();
        for (var unit = 0; unit < 9; unit++)
        {
            if (Full(grid, row => unit * 9 + row)) found.Add("r" + (unit + 1));
            if (Full(grid, row => row * 9 + unit)) found.Add("c" + (unit + 1));
            if (Full(grid, i => (unit / 3 * 3 + i / 3) * 9 + unit % 3 * 3 + i % 3)) found.Add("b" + (unit + 1));
        }
        return found;
    }

    static bool Full(ReadOnlySpan<char> grid, Func<int, int> cellAt)
    {
        var seen = 0;
        for (var i = 0; i < 9; i++)
        {
            var value = grid[cellAt(i)];
            if (value is < '1' or > '9') return false;
            seen |= 1 << (value - '0');
        }
        return seen == 0b1111111110;
    }

    public PendingFitness Result(SudokuPuzzle puzzle, bool daily, long activeMs, DateTimeOffset when)
    {
        var counts = new Dictionary<string, int> { ["row"] = 0, ["col"] = 0, ["box"] = 0 };
        foreach (var unit in order) counts[char.ToLowerInvariant(unit[0]) switch { 'r' => "row", 'c' => "col", _ => "box" }]++;
        var data = new Dictionary<string, object>
        {
            ["seed"] = puzzle.Seed, ["level"] = puzzle.Level.ToString(), ["daily"] = daily, ["active_ms"] = Math.Max(1, activeMs),
            ["moves"] = Math.Min(Moves, 5000), ["mistakes"] = Math.Min(Mistakes, 5000), ["undos"] = Math.Min(Undos, 5000),
            ["note_toggles"] = Math.Min(NoteToggles, 20000), ["units"] = counts, ["unit_order"] = UnitOrder
        };
        // One id per puzzle: solving it again on another device replaces the result instead of counting it twice.
        var id = Convert.ToHexString(SHA256.HashData(Encoding.UTF8.GetBytes("sudoku|" + puzzle.Seed))).ToLowerInvariant()[..32];
        return new PendingFitness(id, "sudoku", when.ToUnixTimeSeconds(), JsonSerializer.Serialize(data));
    }
}
