using System.Text.Json;
using FamilyHub.Client.Core;
using Microsoft.JSInterop;
using static FamilyHub.App.Components.WordleModels;

namespace FamilyHub.App.Components;

// The day changes at midnight, and a word that is half guessed stays until it is finished (owner, 27 Dec 2026). The server
// keeps giving yesterday's word to someone who has guesses in it, and today's once it is done.
public partial class DailyWordle
{
    private const string TodayRequest = "today?local=1&unfinished=1";

    private bool DayOver => DateTimeOffset.TryParse(puzzle?.NextReset, out var reset) && reset <= DateTimeOffset.UtcNow;
    private bool TodayWaits => !practice && Finished && puzzle?.Past == true;

    // A free-play word is on the board: only the daily word waiting behind it moves to the new day.
    private async Task RefreshWaitingDaily()
    {
        try
        {
            await SyncGuesses();
            var updated = await RequestPuzzle(HttpMethod.Get, TodayRequest);
            if (disposed || !practice || syncing) return;
            confirmed = updated.Guesses.Length;
            LoadDaily(updated);
            puzzle = puzzle! with { NextReset = updated.NextReset };
            StateHasChanged();
        }
        catch (Exception error) when (IsRequestError(error)) { Session.Report("wordle", "refresh_failed", error); }
    }

    private async Task PlayToday()
    {
        if (loading || submitting || syncing || !TodayWaits) return;
        if (module is not null)
        {
            try { await module.InvokeVoidAsync("leaveBoard", surface); }
            catch (Exception error) when (error is JSException or JSDisconnectedException) { }
        }
        if (!await ReloadAfterConflict()) return;
        JS.PlayGameSound("newboard");
        boardEntering = true;
        _ = EndBoardEntry(practiceGame = Guid.NewGuid().ToString("N"));
        keyTurns = null; keyboardReleaseAt = 0;
        focusBoard = true;
        StateHasChanged();
    }

    // Guesses made without a connection before midnight still count when the app opens after it.
    private async Task SendWaitingGuesses()
    {
        SavedGuesses? saved = null;
        try { saved = JsonSerializer.Deserialize<SavedGuesses>(Preferences.Default.Get(SaveKey, "null")); }
        catch (JsonException) { }
        if (saved?.Words is not { Length: > 0 and <= 6 } words || !words.All(IsPuzzleWord)) return;
        try
        {
            for (var index = 0; index < words.Length; index++)
                await RequestPuzzle(HttpMethod.Post, "guess", new
                {
                    date = saved.Date, word = words[index], guess_count = index, guess_active_ms = saved.Times?.ElementAtOrDefault(index)
                });
        }
        catch (FamilyHubApiException error) when (error.StatusCode is 400 or 409 or 422) { }
    }
}
