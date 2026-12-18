using System.Text.RegularExpressions;
using FamilyHub.Client.Core;

namespace FamilyHub.App.Components;

// Finished games are kept on the server (the store Fitness and Sudoku use), so the statistics cover every device and a
// daily puzzle finished on the phone shows as finished on the PC. Results wait in a file until the server has them.
public partial class WordFamiliesView
{
    static readonly TimeSpan RequestTimeout = TimeSpan.FromSeconds(8);
    private readonly List<WordFamiliesResult> results = [];
    private WordFamiliesResult? elsewhere;
    private FitnessOutbox? outbox;
    private WordFamiliesStatistics? stats;
    private bool statsOpen;

    private FitnessOutbox Outbox => outbox ??= new FitnessOutbox(Path.Combine(FileSystem.AppDataDirectory,
        "wordfamilies-outbox-" + Regex.Replace(Session.User, "[^A-Za-z0-9_-]", "_") + ".json"));

    private void Recompute() => stats = WordFamiliesStatistics.From(results, today);

    private async Task LoadResultsAsync()
    {
        if (Session.Api is not { } api) return;
        try
        {
            using var timeout = new CancellationTokenSource(RequestTimeout);
            await Outbox.FlushAsync(entry => api.SaveFitnessAsync(entry, timeout.Token));
            var entries = await api.GetFitnessAsync("wordfamilies", timeout.Token);
            if (disposed) return;
            foreach (var result in entries.Select(WordFamiliesResult.From).OfType<WordFamiliesResult>())
                if (results.All(known => known.Seed != result.Seed)) results.Add(result);
            Recompute();
            ApplyRemoteResult();
            await InvokeAsync(StateHasChanged);
        }
        catch (Exception error) when (error is HttpRequestException or OperationCanceledException or FamilyHubApiException or IOException) { }
    }

    // Finished on another device: show every group and that result, and stop the clock here.
    private void ApplyRemoteResult()
    {
        if (checking || game.Finished || game.Found.Count > 0 || game.Mistakes > 0) return;
        if (results.FirstOrDefault(result => result.Seed == game.Puzzle.Seed) is not { } remote) return;
        Pause();
        elsewhere = remote;
        selected.Clear();
        announcement = DoneTitle();
        focusSelector = "#wf-done-title";
    }

    private async Task SubmitResultAsync()
    {
        var pending = game.Result(DateTimeOffset.UtcNow);
        results.RemoveAll(result => result.Seed == game.Puzzle.Seed);
        results.Add(new(game.Puzzle.Seed, game.Daily, game.Won, game.Mistakes, game.ActiveMs, string.Concat(game.Found), DateTimeOffset.UtcNow));
        Recompute();
        Outbox.Add(pending);
        if (Session.Api is not { } api) return;
        try
        {
            using var timeout = new CancellationTokenSource(RequestTimeout);
            await Outbox.FlushAsync(entry => api.SaveFitnessAsync(entry, timeout.Token));
        }
        catch (Exception error) when (error is HttpRequestException or OperationCanceledException or FamilyHubApiException or IOException) { }
    }
}
