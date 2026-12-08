using Microsoft.AspNetCore.Components;
using Microsoft.JSInterop;
using System.Text.Json;
using static FamilyHub.App.Components.WordleModels;

namespace FamilyHub.App.Components;

// Free play: after the daily word, the same board plays a random word on the device. Each finished game is saved
// to the player's free-play stats on the server, apart from the daily results; leaving the page returns to the daily result.
public partial class DailyWordle
{
    private bool practice, practiceLoading;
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

    private async Task StartPractice()
    {
        if (practiceLoading || disposed || puzzle is null) return;
        practiceLoading = true;
        try
        {
            var reply = await Request<JsonElement>(HttpMethod.Get, "random");
            var word = reply.TryGetProperty("word", out var value) ? value.GetString()?.ToLowerInvariant() : null;
            if (disposed) return;
            if (!IsPuzzleWord(word)) throw new JsonException("Invalid random word response.");
            PauseClock();
            clock = null;
            dailySnapshot = practice ? dailySnapshot : puzzle;
            practiceReview = null;
            practiceGame = Guid.NewGuid().ToString("N");
            practice = true;
            draft = ""; revealRow = -1; message = null; shake = false; heldKeyboard = null; keyboardReleaseAt = 0;
            announcement = "New word. Guess a five-letter word.";
            LoadPuzzle(puzzle with { Status = "playing", Guesses = [], Answer = null, LocalSolution = word, Review = null, ActiveMs = null });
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
