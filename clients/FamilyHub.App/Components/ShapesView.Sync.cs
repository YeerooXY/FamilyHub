using System.Text.RegularExpressions;
using FamilyHub.Client.Core;

namespace FamilyHub.App.Components;

// Solved boards are kept on the server (the store Fitness, Sudoku and Word Families use), so the statistics cover every
// device. Results wait in a file until the server has them.
public partial class ShapesView
{
    static readonly TimeSpan RequestTimeout = TimeSpan.FromSeconds(8);
    private readonly List<ShapesResult> results = [];
    private FitnessOutbox? outbox;
    private ShapesStatistics? stats;
    private bool statsOpen;

    private FitnessOutbox Outbox => outbox ??= new FitnessOutbox(Path.Combine(FileSystem.AppDataDirectory,
        "shapes-outbox-" + Regex.Replace(Session.User, "[^A-Za-z0-9_-]", "_") + ".json"));

    private void Recompute() => stats = ShapesStatistics.From(results, Today());

    private async Task LoadResultsAsync()
    {
        if (Session.Api is not { } api) return;
        try
        {
            using var timeout = new CancellationTokenSource(RequestTimeout);
            await Outbox.FlushAsync(entry => api.SaveFitnessAsync(entry, timeout.Token));
            var entries = await api.GetFitnessAsync("shapes", timeout.Token);
            if (disposed) return;
            foreach (var result in entries.Select(ShapesResult.From).OfType<ShapesResult>())
                if (results.All(known => known.Seed != result.Seed)) results.Add(result);
            Recompute();
            // Solved on another device: show it as solved here too.
            if (!game.Solved && results.FirstOrDefault(result => result.Seed == game.Puzzle.Seed) is { } remote && ShapesGame.FromResult(remote, game.Puzzle) is { } solved)
            {
                await KeepFocusAsync();
                Pause();
                Use(solved);
                Save();
                announcement = L["Solved in {0}.", Time(game.ActiveMs)].Value;
            }
            await InvokeAsync(StateHasChanged);
            await LoadSolvesAsync();
        }
        catch (Exception error) when (error is HttpRequestException or OperationCanceledException or FamilyHubApiException or IOException) { }
    }

    private async Task SubmitResultAsync()
    {
        var pending = game.Result(DateTimeOffset.UtcNow);
        results.RemoveAll(result => result.Seed == game.Puzzle.Seed);
        results.Add(new(game.Puzzle.Seed, game.Puzzle.Level, game.Daily, game.ActiveMs, game.Moves, game.Turns, DateTimeOffset.UtcNow, game.Steps, game.Hints));
        Recompute();
        Outbox.Add(pending);
        if (Session.Api is not { } api) return;
        try
        {
            using var timeout = new CancellationTokenSource(RequestTimeout);
            await Outbox.FlushAsync(entry => api.SaveFitnessAsync(entry, timeout.Token));
            await LoadSolvesAsync();
        }
        catch (Exception error) when (error is HttpRequestException or OperationCanceledException or FamilyHubApiException or IOException) { }
    }
}
