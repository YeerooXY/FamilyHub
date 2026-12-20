using System.Text.Json;
using FamilyHub.Client.Core;

namespace FamilyHub.App.Components;

// New puzzles that were started and left wait in the New puzzle window. Each one is saved on the device like the game on
// screen; this list only remembers which ones there are, the last played first.
public partial class SudokuView
{
    private const int UnfinishedKept = 12;
    private List<Saved> unfinished = [];

    private string UnfinishedKey => $"sudoku-{Session.User}-unfinished";

    private List<string> UnfinishedSeeds()
    {
        try { return JsonSerializer.Deserialize<List<string>>(Preferences.Default.Get(UnfinishedKey, "[]")) ?? []; }
        catch (JsonException) { return []; }
    }

    private void RememberUnfinished()
    {
        if (daily) return;
        var before = UnfinishedSeeds();
        var seeds = before.Where(seed => seed != puzzle.Seed).ToList();
        var started = notes.Any(marks => marks != 0) || !values.AsSpan().SequenceEqual(puzzle.Givens);
        if (started && !solved) seeds.Insert(0, puzzle.Seed);
        foreach (var dropped in seeds.Skip(UnfinishedKept)) Preferences.Default.Remove(Key(dropped));
        seeds = seeds.Take(UnfinishedKept).ToList();
        if (!seeds.SequenceEqual(before)) Preferences.Default.Set(UnfinishedKey, JsonSerializer.Serialize(seeds));
    }

    // Without the puzzle on screen and the ones solved on another device.
    private List<Saved> Unfinished() => UnfinishedSeeds()
        .Where(seed => seed != puzzle.Seed && results.All(result => result.Seed != seed))
        .Select(Load).OfType<Saved>().Where(saved => !saved.Solved).ToList();

    private async Task Continue(Saved saved)
    {
        Pause(); Save();
        Restore(saved);
        Save();
        await Started("Puzzle continued, {0}");
    }

    // The board as a small picture: a square for every number in it.
    private static string FilledCells(string values) => string.Concat(Enumerable.Range(0, Sudoku.Cells)
        .Where(cell => values[cell] != '0').Select(cell => $"M{cell % 9} {cell / 9}h1v1h-1z"));
}
