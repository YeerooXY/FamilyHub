using FamilyHub.Client.Core;
using Microsoft.AspNetCore.Components;
using Microsoft.JSInterop;

namespace FamilyHub.App.Components;

// A lost word ends with a roulette over the words that still fitted on the last turn (owner, 18 Dec 2026).
public partial class DailyWordle
{
    private ElementReference rouletteDialog;
    private long rouletteDue;
    private bool rouletteOpen, showRoulette, rouletteToBoard, rouletteToPractice;
    private (string Answer, List<string> Words)? roulette;

    // Called when a guess ends the game, both for the daily word and for free play.
    private void NoteLoss()
    {
        if (puzzle?.Status == "lost") rouletteDue = Environment.TickCount64 + RevealMilliseconds;
    }

    private (string Answer, List<string> Words)? RouletteWords()
    {
        if (puzzle is not { Status: "lost", Guesses.Length: > 0 } lost || (lost.Answer ?? lost.LocalSolution) is not { } answer) return null;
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
        if (rouletteDue == 0 || module is null || puzzle is not { Status: "lost" } lost) return;
        var remaining = Math.Max(0, rouletteDue - Environment.TickCount64);
        rouletteDue = 0;
        var game = practice ? practiceGame : lost.Date;
        try
        {
            if (!await module.InvokeAsync<bool>("afterReveal", lifetime.Token, surface, remaining, false) || disposed ||
                puzzle?.Status != "lost" || (practice ? practiceGame : puzzle.Date) != game) return;
            roulette = RouletteWords();
            if (roulette is null) return;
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
        await module.InvokeVoidAsync("wheel", rouletteDialog);
    }

    private async Task RouletteClosed()
    {
        rouletteOpen = false;
        if (rouletteToBoard) { rouletteToBoard = false; OpenFamilyBoard(Session.User); }
        else if (rouletteToPractice) { rouletteToPractice = false; await StartPractice(); }
    }
}
