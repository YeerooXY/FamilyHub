using System.Text.RegularExpressions;
using FamilyHub.App.Services;
using FamilyHub.Client.Core;
using Microsoft.JSInterop;

namespace FamilyHub.App.Components;

// Results on the server (the store the other games use), the family's solutions of the same board, and shared puzzles.
public partial class ToppleView
{
    private const string FewestId = "~fewest";
    static readonly TimeSpan RequestTimeout = TimeSpan.FromSeconds(8);
    private readonly List<ToppleResult> results = [];
    private List<(ListenerProfile Profile, ToppleGame Game)> solves = [];
    private FitnessOutbox? outbox;
    private ToppleStatistics? stats;
    private ToppleGame? fewest;
    private SharedPuzzles shares = null!;
    private Task sending = Task.CompletedTask;
    // Whose solution the board shows; empty until one is chosen.
    private string shownId = "";

    private FitnessOutbox Outbox => outbox ??= new FitnessOutbox(Path.Combine(FileSystem.AppDataDirectory,
        "topple-outbox-" + Regex.Replace(Session.User, "[^A-Za-z0-9_-]", "_") + ".json"));

    private ListenerProfile Me => Session.Profiles.FirstOrDefault(profile => profile.Id == Session.User) ?? new() { Id = Session.User, Name = Session.ProfileName };

    // Your moves, the family's, and the shortest way, each ready to watch.
    private IEnumerable<(string Id, string Name, ToppleGame Game)> Solutions =>
        solves.Select(solve => (solve.Profile.Id, solve.Profile.Name, solve.Game)).Prepend((Me.Id, Me.Name, game))
            .Concat(fewest is { } best && game.Moves > game.Board.Best ? [(FewestId, L["Fewest"].Value, best)] : []);

    private ToppleGame Shown => finished ? Solutions.FirstOrDefault(solution => solution.Id == shownId).Game ?? game : game;

    private void ShowFinished()
    {
        finished = game.Solved;
        solves = [];
        shownId = "";
        fewest = finished && Topple.Solve(game.Board, game.Board.Start) is { } path ? ToppleGame.Replay(game.Board, game.Daily, ToppleGame.PathOf(path), 0) : null;
    }

    private async Task WatchAsync(string id)
    {
        if (module is null || !finished) return;
        shownId = id;
        var shown = Solutions.First(solution => solution.Id == id);
        announcement = L["{0}: {1} moves", shown.Name, shown.Game.Moves].Value;
        try { await module.InvokeVoidAsync("watch", surface, Pose(game.Board.Start), shown.Game.Steps.Select(step => Pose(step.At, step.Fell, step.Move)), shown.Game.Moves == game.Board.Best); }
        catch (Exception error) when (error is JSException or JSDisconnectedException) { }
    }

    private async Task LoadResultsAsync()
    {
        if (Session.Api is not { } api) return;
        try
        {
            using var timeout = new CancellationTokenSource(RequestTimeout);
            await Outbox.FlushAsync(entry => api.SaveFitnessAsync(entry, timeout.Token));
            var entries = await api.GetFitnessAsync("topple", timeout.Token);
            if (disposed) return;
            foreach (var result in entries.Select(ToppleResult.From).OfType<ToppleResult>())
                if (results.All(known => known.Seed != result.Seed)) results.Add(result);
            // Solved on another device: show it as solved here too.
            if (!game.Solved && !game.Retry && results.FirstOrDefault(result => result.Seed == game.Board.Seed) is { } remote && ToppleGame.FromResult(remote, game.Board) is { } solved)
            {
                await KeepFocusAsync();
                Pause();
                Use(solved);
                Save();
                announcement = DoneTitle;
                await DrawBoardAsync();
            }
            await InvokeAsync(StateHasChanged);
            await LoadSolvesAsync();
        }
        catch (Exception error) when (error is HttpRequestException or OperationCanceledException or FamilyHubApiException or IOException) { }
    }

    // A board played again counts only when it took fewer moves, or as many in less time.
    private void SubmitResult()
    {
        var result = game.Result(DateTimeOffset.UtcNow);
        if (results.FirstOrDefault(earlier => earlier.Seed == result.Seed) is { } known && !result.Beats(known)) return;
        results.RemoveAll(earlier => earlier.Seed == result.Seed);
        results.Add(result);
        Outbox.Add(result.Pending());
        sending = SendAsync();
    }

    private async Task SendAsync()
    {
        if (Session.Api is not { } api) return;
        try
        {
            using var timeout = new CancellationTokenSource(RequestTimeout);
            await Outbox.FlushAsync(entry => api.SaveFitnessAsync(entry, timeout.Token));
        }
        catch (Exception error) when (error is HttpRequestException or OperationCanceledException or FamilyHubApiException or IOException) { }
    }

    private async Task LoadSolvesAsync()
    {
        // The server opens the family's solutions once your own is there.
        await sending;
        if (!game.Daily || !finished || Session.Api is not { } api) return;
        var board = game.Board;
        try
        {
            using var timeout = new CancellationTokenSource(RequestTimeout);
            var entries = await api.GetSharedBoardAsync("topple", ToppleGame.ResultId(board.Seed), timeout.Token);
            await InvokeAsync(() =>
            {
                if (disposed || !finished || !ReferenceEquals(game.Board, board)) return;
                var found = new List<(ListenerProfile Profile, ToppleGame Game)>();
                foreach (var entry in entries)
                    if (entry.Author != Session.User && Session.Profiles.FirstOrDefault(profile => profile.Id == entry.Author) is { } profile
                        && ToppleResult.From(entry) is { } result && ToppleGame.FromResult(result, board) is { } solve)
                        found.Add((profile, solve));
                solves = [.. found.OrderBy(solve => solve.Game.Moves).ThenBy(solve => solve.Game.ActiveMs)];
                StateHasChanged();
            });
        }
        catch (Exception error) when (error is HttpRequestException or OperationCanceledException or FamilyHubApiException or IOException) { }
    }

    // Daily boards you solved before today, newest first.
    private List<(DateOnly Day, ToppleResult Result)> PastBoards() =>
        [.. results.Where(result => result.Daily && PastDay(result.Seed) is not null)
            .Select(result => (Day: PastDay(result.Seed)!.Value, Result: result)).OrderByDescending(board => board.Day)];

    // Shared puzzles, as in Shapes: a free-play board goes out as a link; one that comes in starts, or waits for today's board.
    private string SharePuzzle => game.Board.Level.ToString().ToLowerInvariant() + "." + game.Board.Seed;
    private string? SharedFrom => game.Daily ? null : shares.From(SharePuzzle);

    private bool DailyInProgress()
    {
        Save();
        return PastInProgress || Enum.GetValues<ToppleLevel>().Any(level => Load(Shapes.DailySeed(Today(), level.ToString())) is { Solved: false, Moves: > 0 });
    }

    private void WatchShared() => GameLinks.Arrived += SharedArrived;
    private void StopShared() => GameLinks.Arrived -= SharedArrived;
    private void SharedArrived(string kind) { if (kind == "topple") _ = InvokeAsync(TakeSharedAsync); }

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

    private Task PlayShared(SharedGame shared)
    {
        var parts = shared.Puzzle.Split('.');
        return Start(Topple.Generate(parts[1], Enum.Parse<ToppleLevel>(parts[0], true)), false);
    }
}
