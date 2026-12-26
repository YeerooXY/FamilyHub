using Microsoft.AspNetCore.Components;
using Microsoft.JSInterop;
using System.Text.Json;
using static FamilyHub.App.Components.WordleModels;

namespace FamilyHub.App.Components;

// Free play: after the daily word, the same board plays a random word on the device. Each finished game is saved
// to the player's free-play stats on the server, apart from the daily results; leaving the page returns to the daily result.
public partial class DailyWordle
{
    private bool practice, practiceLoading, boardEntering;
    private Puzzle? dailySnapshot;
    private GuessReview? practiceReview;
    private string practiceGame = "";
    private ElementReference practiceStatsDialog;
    private WordlePracticeStats? practiceStats;
    private bool practiceStatsOpen, showPracticeStats;

    private void OpenPracticeStats() { practiceStatsOpen = true; showPracticeStats = true; }

    private async Task ShowPracticeStatsDialog()
    {
        if (!showPracticeStats || module is null) return;
        showPracticeStats = false;
        await module.InvokeVoidAsync("open", practiceStatsDialog, "dw-practice-stats-open");
        if (practiceStats is not null) await practiceStats.FocusAsync();
    }
    private sealed record PracticeReviewReply(GuessReview? Review);

    private Task StartPractice() => StartPracticeWith(null);

    // A shared word is given; otherwise the server picks one.
    private async Task StartPracticeWith(string? given)
    {
        if (practiceLoading || disposed || puzzle is null) return;
        practiceLoading = true;
        try
        {
            string? word = given;
            if (word is null)
            {
                var reply = await Request<JsonElement>(HttpMethod.Get, NewWordsOnly ? "random?new=1" : "random");
                word = reply.TryGetProperty("word", out var value) ? value.GetString()?.ToLowerInvariant() : null;
                if (NewWordsOnly && reply.TryGetProperty("new", out var fresh) && fresh.ValueKind == JsonValueKind.False)
                    ShowToast("The family has guessed every word, so this one is from the whole list.", false);
            }
            if (disposed) return;
            if (!IsPuzzleWord(word)) throw new JsonException("Invalid random word response.");
            PauseClock();
            clock = null;
            // The finished board slides away as a picture while the new one slides in (owner, 13 Dec 2026).
            if (module is not null)
            {
                try { await module.InvokeVoidAsync("leaveBoard", surface); }
                catch (Exception error) when (error is JSException or JSDisconnectedException) { }
            }
            JS.PlayGameSound("newboard");
            boardEntering = true;
            _ = EndBoardEntry(practiceGame = Guid.NewGuid().ToString("N"));
            dailySnapshot = practice ? dailySnapshot : puzzle;
            practiceReview = null;
            practice = true;
            sharedWordFrom = null;
            draft = ""; revealRow = -1; message = null; shake = false; keyTurns = null; keyboardReleaseAt = 0;
            announcement = "New word. Guess a five-letter word.";
            // A random word belongs to no day, so the day's special note stays with the daily word.
            LoadPuzzle(puzzle with { Status = "playing", Guesses = [], Answer = null, LocalSolution = word, Review = null, ActiveMs = null, Special = false });
            focusBoard = true;
        }
        catch (Exception error) when (IsRequestError(error))
        {
            Session.Report("wordle", "practice_start_failed", error);
            if (!disposed) message = "Couldn’t start a new word. Try again.";
        }
        finally
        {
            practiceLoading = false;
            if (!disposed) StateHasChanged();
        }
    }

    // The entry class only lives for the slide, so it never overrides the typing pop or the flip of the new word.
    private async Task EndBoardEntry(string game)
    {
        await Task.Delay(1000);
        if (disposed || practiceGame != game || !boardEntering) return;
        boardEntering = false;
        await InvokeAsync(StateHasChanged);
    }

    // Saves a finished free-play game and fetches its suggested better words; the badges already show without them.
    private async Task LoadPracticeReview()
    {
        if (puzzle is not { Answer: var answer, LocalSolution: var solution, Guesses: { Length: > 0 } guesses } || !practice) return;
        var word = solution ?? answer;
        var played = guesses.Select(g => g.Word).ToArray();
        try
        {
            // The game id saves this result once in the free-play stats, however often the review is requested.
            var reply = await Request<PracticeReviewReply>(HttpMethod.Post, "practice-review", new { word, guesses = played, game = practiceGame });
            if (disposed || !practice || puzzle?.Guesses.Select(g => g.Word).SequenceEqual(played) != true) return;
            practiceReview = reply?.Review;
            StateHasChanged();
        }
        catch (Exception error) when (IsRequestError(error)) { Session.Report("wordle", "practice_review_failed", error); }
    }
}
