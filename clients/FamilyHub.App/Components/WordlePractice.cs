using System.Text.Json;
using static FamilyHub.App.Components.WordleModels;

namespace FamilyHub.App.Components;

// Free play: after the daily word, the same board plays a random word. It is played on the device,
// nothing is saved or sent, and leaving the page returns to the daily result.
public partial class DailyWordle
{
    private bool practice, practiceLoading;
    private Puzzle? dailySnapshot;
    private GuessReview? practiceReview;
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
            practice = true;
            draft = ""; revealRow = -1; message = null; shake = false; heldKeyboard = null; keyboardReleaseAt = 0;
            announcement = "New word. Guess a five-letter word.";
            LoadPuzzle(puzzle with { Status = "playing", Guesses = [], Answer = null, LocalSolution = word, Review = null, ActiveMs = null });
            focusBoard = true;
        }
        catch (Exception error) when (IsRequestError(error))
        {
            if (!disposed) message = "Couldn’t start a new word. Try again.";
        }
        finally
        {
            practiceLoading = false;
            if (!disposed) StateHasChanged();
        }
    }

    // Suggested better words for a finished free-play game; the badges already show without them.
    private async Task LoadPracticeReview()
    {
        if (puzzle is not { Answer: var answer, LocalSolution: var solution, Guesses: { Length: > 0 } guesses } || !practice) return;
        var word = solution ?? answer;
        var played = guesses.Select(g => g.Word).ToArray();
        try
        {
            var reply = await Request<PracticeReviewReply>(HttpMethod.Post, "practice-review", new { word, guesses = played });
            if (disposed || !practice || puzzle?.Guesses.Select(g => g.Word).SequenceEqual(played) != true) return;
            practiceReview = reply?.Review;
            StateHasChanged();
        }
        catch (Exception error) when (IsRequestError(error)) { }
    }
}
