using FamilyHub.App.Services;
using FamilyHub.Client.Core;

namespace FamilyHub.App.Components;

// Shared puzzles, as in Sudoku: a free-play board goes out as a link; one that comes in starts, or waits for today's board.
public partial class ShapesView
{
    private SharedPuzzles shares = null!;

    private string SharePuzzle => game.Puzzle.Level.ToString().ToLowerInvariant() + "." + game.Puzzle.Seed;
    private string? SharedFrom => game.Daily ? null : shares.From(SharePuzzle);

    private bool DailyInProgress()
    {
        Save();
        return PastInProgress || Enum.GetValues<ShapesLevel>().Any(level => Load(Shapes.DailySeed(Today(), level.ToString())) is { Solved: false, Moves: > 0 });
    }

    private void WatchShared() => GameLinks.Arrived += SharedArrived;
    private void StopShared() => GameLinks.Arrived -= SharedArrived;
    private void SharedArrived(string kind) { if (kind == "shapes") _ = InvokeAsync(TakeSharedAsync); }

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
        if (disposed || clearing || module is null) return false;
        var waiting = DailyInProgress();
        if (shares.Accept(shared, waiting, out _) is { } play) await PlayShared(play);
        else announcement = SharedText.Waiting(L, shares.Name(shared));
        return true;
    }

    private Task PlayShared(SharedGame shared)
    {
        var parts = shared.Puzzle.Split('.');
        return Start(Shapes.Generate(parts[1], Enum.Parse<ShapesLevel>(parts[0], true)), false);
    }
}
