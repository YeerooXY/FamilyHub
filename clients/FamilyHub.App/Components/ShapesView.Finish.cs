using FamilyHub.Client.Core;
using Microsoft.JSInterop;

namespace FamilyHub.App.Components;

// The solved board: its time against the player's best at the level, as in Sudoku (owner, 29 Dec 2026). Boards with hints never count.
public partial class ShapesView
{
    private long? before;
    private bool showGold;

    private long? BestMs => stats?.Levels.FirstOrDefault(level => level.Level == game.Puzzle.Level)?.BestMs;
    private PuzzleFinish? Finish => game is { Solved: true, Hints: 0 } ? PuzzleFinish.Of(game.ActiveMs, before ?? EarlierBest(), BestMs) : null;
    private bool GoldBoard => Finish?.Kind == PuzzleFinishKind.Best;

    private long? EarlierBest() => results.FirstOrDefault(result => result.Seed == game.Puzzle.Seed) is { } mine
        ? results.Where(result => result.Level == mine.Level && result.Seed != mine.Seed && result.Hints == 0 && result.When < mine.When).Min(result => (long?)result.ActiveMs) : null;

    private string FinishNote => Finish switch
    {
        { Kind: PuzzleFinishKind.Best, AgainstMs: { } old } finish => L["Best before {0}, faster by {1}", Time(old), Time(finish.DifferenceMs)].Value,
        { Kind: PuzzleFinishKind.Slower, AgainstMs: { } best } finish => L["Best time {0}, slower by {1}", Time(best), Time(finish.DifferenceMs)].Value,
        { Kind: PuzzleFinishKind.Tied } => L["Same as your best"].Value,
        { Kind: PuzzleFinishKind.First } => L["Your first time at this level"].Value,
        _ => BestMs is { } best ? L["Best time {0}", Time(best)].Value : ""
    };

    private void Finished()
    {
        Pause();
        celebrate = true;
        before = BestMs;
        selected = null;
        ShowFinished();
        _ = SubmitResultAsync();
        showGold = GoldBoard;
        Play(showGold ? "best" : "solved");
        announcement = string.Join(". ", new[] { L["Solved in {0}", Time(game.ActiveMs)].Value, showGold ? L["New best time"].Value : "", FinishNote }.Where(part => part.Length > 0)) + ".";
        focusSelector = "#sh-done-title";
    }

    private async Task ShowGoldAsync()
    {
        if (!showGold || module is null) return;
        showGold = false;
        if (Finish?.AgainstMs is { } from) await module.InvokeVoidAsync("newBest", surface, ".sh-board", from, game.ActiveMs);
    }
}
