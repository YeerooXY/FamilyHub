using FamilyHub.Client.Core;
using Microsoft.AspNetCore.Components;
using Microsoft.JSInterop;

namespace FamilyHub.App.Components;

// The last guess is decided by a reel over the words that still fitted (owner, 18 and 29 Dec 2026). It covers the whole screen before a
// tile turns, for a win as well as for a loss, so neither the board nor the reel's coming gives the result away.
public partial class DailyWordle
{
    private ElementReference rouletteDialog;
    private long rouletteDue;
    private bool rouletteOpen, showRoulette, rouletteToBoard, rouletteToPractice;
    private (string Answer, List<string> Words)? roulette;

    private bool covered, reviewWaits;

    // Called when a guess ends the game, both for the daily word and for free play. One word left holds no suspense, so that loss shows
    // its board first.
    private void NoteEnding()
    {
        covered = reviewWaits = false;
        roulette = null;
        if (!Finished || puzzle is not { Guesses.Length: 6 }) return;
        roulette = RouletteWords();
        covered = roulette is { Words.Count: > 1 };
        if (puzzle.Status == "lost") rouletteDue = Environment.TickCount64 + (covered ? 0 : RevealMilliseconds);
        else if (covered)
        {
            rouletteDue = Environment.TickCount64;
            reviewWaits = resultRevealUntil != 0;
            resultRevealUntil = 0;
        }
    }

    private (string Answer, List<string> Words)? RouletteWords()
    {
        if (puzzle is not { Status: "won" or "lost", Guesses.Length: > 0 } lost || (lost.Status == "won" ? lost.Guesses[^1].Word.ToLowerInvariant() : lost.Answer ?? lost.LocalSolution) is not { } answer) return null;
        var pool = AllowedWords.Value.Append(answer).Distinct();
        foreach (var guess in lost.Guesses[..^1])
        {
            var colours = WordleGrades.Colours(guess.Marks);
            pool = pool.Where(word => WordleGrades.Colours(guess.Word, word) == colours);
        }
        var words = pool.ToList();
        return (answer, words.Contains(answer) ? words : [.. words, answer]);
    }

    private async Task ShowRouletteAfterReveal()
    {
        if (rouletteDue == 0 || module is null || puzzle is not { Status: "won" or "lost" } lost) return;
        var remaining = Math.Max(0, rouletteDue - Environment.TickCount64);
        rouletteDue = 0;
        var game = practice ? practiceGame : lost.Date;
        try
        {
            var shown = await module.InvokeAsync<bool>("afterReveal", lifetime.Token, surface, remaining, false);
            if (disposed || puzzle?.Status != lost.Status || (practice ? practiceGame : puzzle.Date) != game) return;
            if (!shown || (roulette ??= RouletteWords()) is null) { ShowWaitingReview(); return; }
            rouletteOpen = showRoulette = true;
            StateHasChanged();
        }
        catch (Exception error) when (error is JSDisconnectedException or OperationCanceledException or ObjectDisposedException) { }
    }

    private async Task OpenRouletteDialog()
    {
        if (!showRoulette || module is null) return;
        showRoulette = false;
        await module.InvokeVoidAsync("open", rouletteDialog);
        await module.InvokeVoidAsync("wheel", rouletteDialog, covered ? Ending(puzzle?.Status ?? "") : "");
    }

    private async Task RouletteClosed()
    {
        rouletteOpen = false;
        if (rouletteToBoard) { rouletteToBoard = reviewWaits = false; OpenFamilyBoard(Session.User); }
        else if (rouletteToPractice) { rouletteToPractice = false; await StartPractice(); }
        else ShowWaitingReview();
    }

    // The player's own results follow a win once the reel has closed.
    private void ShowWaitingReview()
    {
        if (!reviewWaits) return;
        reviewWaits = false;
        resultRevealUntil = Environment.TickCount64 + 400;
        StateHasChanged();
    }
}
