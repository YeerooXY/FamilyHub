using FamilyHub.Client.Core;
using Microsoft.JSInterop;

namespace FamilyHub.App.Components;

// The solved board: the time, how it stands against the player's best, and the golden ending of a new best (owner, 28 Dec 2026)
// and of the first win at a level (owner, 1 Jan 2027).
public partial class SudokuView
{
    static readonly TimeSpan GoldenEnding = TimeSpan.FromSeconds(3);
    private long? before;
    private int lastCell = 40;
    private bool showGold;

    private PuzzleFinish Finish => PuzzleFinish.Of(activeMs, before ?? EarlierBest(), Fastest(BestMs(puzzle.Level), Best(puzzle.Level)));
    private bool GoldBoard => solved && together is null && Finish.Kind is PuzzleFinishKind.Best or PuzzleFinishKind.First;

    private static long? Fastest(long? one, long? other) => one is { } a && other is { } b ? Math.Min(a, b) : one ?? other;

    // For a puzzle solved on another device: the best of the ones solved before it.
    private long? EarlierBest() => results.FirstOrDefault(result => result.Seed == puzzle.Seed) is { } mine
        ? results.Where(result => result.Level == mine.Level && result.Seed != mine.Seed && result.When < mine.When).Min(result => (long?)result.ActiveMs) : null;

    private void Finished()
    {
        Pause();
        before = Fastest(BestMs(puzzle.Level), Best(puzzle.Level));
        solved = celebrate = focusGrid = true;
        noteMode = false;
        checkpoints = [];
        lastCell = selected;
        RecordBest();
        _ = SubmitResultAsync();
        var finish = Finish;
        showGold = GoldBoard;
        Sound(showGold ? "sudokubest" : "sudoku" + puzzle.Level.ToString().ToLowerInvariant(), 140);
        announcement = string.Join(". ", new[] { L["Solved in {0}", Time(activeMs)].Value, finish.Kind == PuzzleFinishKind.Slower ? "" : FinishTitle(finish),
            finish.AgainstMs is { } against && finish.Kind != PuzzleFinishKind.Tied ? L[showGold ? "Best before" : "Best time"].Value + ": " + Time(against) : "" }.Where(part => part.Length > 0)) + ".";
        _ = SettleAsync(puzzle.Seed);
    }

    // A board that is shown again, after a lesson for example, would play its ending once more.
    private async Task SettleAsync(string seed)
    {
        try { await Task.Delay(GoldenEnding, lifetime.Token); }
        catch (OperationCanceledException) { return; }
        if (disposed || puzzle.Seed != seed) return;
        celebrate = false;
        await InvokeAsync(StateHasChanged);
    }

    private async Task ShowGoldAsync()
    {
        if (!showGold || module is null) return;
        showGold = false;
        // With no earlier time the clock stands still while the paper flies.
        await module.InvokeVoidAsync("newBest", surface, $".sd-cell[data-cell=\"{lastCell}\"]", Finish.AgainstMs ?? activeMs, activeMs);
    }

    private string FinishTitle(PuzzleFinish finish) => L[finish.Kind switch
    {
        PuzzleFinishKind.Best => "New best time",
        PuzzleFinishKind.First => "Your first time at this level",
        PuzzleFinishKind.Tied => "Same as your best",
        _ => "Solved"
    }].Value;

    // A new best spreads in rings from the last number; a plain solve runs from the top-left corner.
    private int Wave(int row, int column) => GoldBoard || together is not null ? (int)(Math.Sqrt(Math.Pow(row - lastCell / 9, 2) + Math.Pow(column - lastCell % 9, 2)) * 70) : (row + column) * 45;
}
