using FamilyHub.App.Services;
using FamilyHub.Client.Core;

namespace FamilyHub.App.Components;

// Shared puzzles: a free-play board goes out as a link, and a link that comes in starts its board, or waits while today's
// puzzle is half done and is offered when it is solved.
public partial class SudokuView
{
    private SharedPuzzles shares = null!;

    private string SharePuzzle => puzzle.Level.ToString().ToLowerInvariant() + "." + puzzle.Seed;
    private string? SharedFrom => daily ? null : shares.From(SharePuzzle);

    private bool DailyInProgress()
    {
        Save();
        return PastInProgress || Enum.GetValues<SudokuLevel>().Any(level => Load(Shapes.DailySeed(Today(), level.ToString())) is { Solved: false, Moves: > 0 });
    }

    private void WatchShared() => GameLinks.Arrived += SharedArrived;
    private void StopShared() => GameLinks.Arrived -= SharedArrived;
    private void SharedArrived(string game) { if (game == "sudoku") _ = InvokeAsync(async () => { await TakeInviteAsync(); await TakeSharedAsync(); }); }

    private async Task TakeSharedAsync()
    {
        if (disposed || module is null) return;
        var arrived = shares.Arrive(DailyInProgress(), out var queued);
        if (arrived is not null || queued) JS.PlayGameSound("received");
        if (arrived is { } shared) await PlayShared(shared);
        else if (queued) { announcement = SharedText.Waiting(L, shares.Name(shares.Queued!)); StateHasChanged(); }
    }

    private Task PlayQueued() => shares.TakeQueued() is { } shared ? PlayShared(shared) : Task.CompletedTask;

    private async Task<bool> OpenInboxPuzzle(SharedGame shared)
    {
        if (disposed || module is null) return false;
        var waiting = DailyInProgress();
        if (shares.Accept(shared, waiting, out _) is { } play) await PlayShared(play);
        else announcement = SharedText.Waiting(L, shares.Name(shared));
        return true;
    }

    private async Task PlayShared(SharedGame shared)
    {
        var parts = shared.Puzzle.Split('.');
        Pause(); Save();
        Begin(Sudoku.Generate(parts[1], Enum.Parse<SudokuLevel>(parts[0], true)), false);
        await Started();
    }
}
