using FamilyHub.App.Services;
using FamilyHub.Client.Core;

namespace FamilyHub.App.Components;

// Shared puzzles, as in Sudoku: a free-play deal goes out as a link; one that comes in starts, or waits for today's puzzle.
public partial class WordFamiliesView
{
    private SharedPuzzles shares = null!;

    private string? SharedFrom => game.Daily ? null : shares.From(game.Puzzle.Seed);

    private bool DailyInProgress()
    {
        Save();
        return PastInProgress || !DailyFinished && Load(WordFamilies.DailySeed(today)) is { Finished: false, Guesses.Count: > 0 };
    }

    private void WatchShared() => GameLinks.Arrived += SharedArrived;
    private void StopShared() => GameLinks.Arrived -= SharedArrived;
    private void SharedArrived(string kind) { if (kind == "word-families") _ = InvokeAsync(TakeSharedAsync); }

    private async Task TakeSharedAsync()
    {
        if (disposed || module is null) return;
        var arrived = shares.Arrive(DailyInProgress(), out var queued);
        if (arrived is not null || queued) JS.PlayGameSound("received");
        if (arrived is { } shared) await PlayShared(shared);
        else if (queued) { announcement = SharedText.Waiting(L, shares.Name(shares.Queued!)); StateHasChanged(); }
    }

    private Task PlayQueued() => checking || leaving || shares.TakeQueued() is not { } shared ? Task.CompletedTask : PlayShared(shared);

    private async Task<bool> OpenInboxPuzzle(SharedGame shared)
    {
        if (disposed || checking || leaving || module is null) return false;
        var waiting = DailyInProgress();
        if (shares.Accept(shared, waiting, out _) is { } play) await PlayShared(play);
        else announcement = SharedText.Waiting(L, shares.Name(shared));
        return true;
    }

    private Task PlayShared(SharedGame shared) => Start(shared.Puzzle, false);
}
