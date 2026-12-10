using System.Text.RegularExpressions;
using FamilyHub.Client.Core;
using Microsoft.AspNetCore.Components;
using Microsoft.JSInterop;

namespace FamilyHub.App.Components;

// Solved puzzles are kept on the server (the same store the Fitness results use), so a puzzle cleared on the phone also
// shows as cleared on the PC, and the statistics cover every device. Results wait in a file until the server has them.
public partial class SudokuView
{
    static readonly TimeSpan RequestTimeout = TimeSpan.FromSeconds(8);
    private readonly List<SudokuResult> results = [];
    private SudokuPlay play = new();
    private FitnessOutbox? outbox;
    private SudokuStatistics? stats;
    private bool statsOpen, showStats, resultsLoaded;
    private ElementReference statsDialog;

    private FitnessOutbox Outbox => outbox ??= new FitnessOutbox(Path.Combine(FileSystem.AppDataDirectory,
        "sudoku-outbox-" + Regex.Replace(Session.User, "[^A-Za-z0-9_-]", "_") + ".json"));

    private void Recompute() => stats = SudokuStatistics.From(results, Today());

    private async Task LoadResultsAsync()
    {
        if (Session.Api is not { } api) return;
        try
        {
            using var timeout = new CancellationTokenSource(RequestTimeout);
            await Outbox.FlushAsync(entry => api.SaveFitnessAsync(entry, timeout.Token));
            var entries = await api.GetFitnessAsync("sudoku", timeout.Token);
            if (disposed) return;
            foreach (var result in entries.Select(SudokuResult.From).OfType<SudokuResult>())
                if (results.All(known => known.Seed != result.Seed)) results.Add(result);
            resultsLoaded = true;
            Recompute();
            // Solved on another device: show this puzzle as solved here too.
            if (!solved && results.FirstOrDefault(result => result.Seed == puzzle.Seed) is { } remote) ApplySolved(remote);
            await InvokeAsync(StateHasChanged);
        }
        catch (Exception error) when (error is HttpRequestException or OperationCanceledException or FamilyHubApiException or IOException) { }
    }

    private void ApplySolved(SudokuResult remote)
    {
        Pause();
        values = puzzle.Solution.ToCharArray();
        notes = new int[Sudoku.Cells];
        conflicts = new bool[Sudoku.Cells];
        undo.Clear();
        activeMs = remote.ActiveMs;
        solved = true;
        celebrate = false;
        announcement = L["Solved in {0}.", Time(activeMs)].Value;
        Save();
    }

    private async Task SubmitResultAsync()
    {
        var pending = play.Result(puzzle, daily, activeMs, DateTimeOffset.UtcNow);
        results.RemoveAll(result => result.Seed == puzzle.Seed);
        results.Add(new(puzzle.Seed, puzzle.Level, daily, activeMs, play.Moves, play.Mistakes, play.Undos, play.NoteToggles, play.UnitOrder, DateTimeOffset.UtcNow));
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

    private void OpenStats() { Recompute(); statsOpen = true; showStats = true; }

    private long? BestMs(SudokuLevel level) => resultsLoaded || results.Count > 0
        ? stats?.Levels.FirstOrDefault(item => item.Level == level)?.BestMs ?? Best(level) : Best(level);

    private string StyleSentence() => stats?.Style.Favourite switch
    {
        "row" => L["You usually finish rows first."].Value,
        "column" => L["You usually finish columns first."].Value,
        "box" => L["You usually finish boxes first."].Value,
        "mixed" => L["You mix rows, columns and boxes."].Value,
        _ => L["Solve a few puzzles to see how you play."].Value
    };

    private static string Decimal(double value) => value.ToString("0.0", System.Globalization.CultureInfo.CurrentCulture);
}
