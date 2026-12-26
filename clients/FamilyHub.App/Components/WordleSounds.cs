using Microsoft.JSInterop;
using static FamilyHub.App.Components.WordleModels;

namespace FamilyHub.App.Components;

public partial class DailyWordle
{
    private async Task RevealSounds(string status)
    {
        if (module is null || puzzle?.Guesses.LastOrDefault() is not { } guess) return;
        try { await module.InvokeVoidAsync("reveal", surface, Enumerable.Range(0, guess.Word.Length).Select(column => GuessMark(guess, column)).ToArray(), status); }
        catch (Exception error) when (error is JSException or JSDisconnectedException or TaskCanceledException) { }
    }
}
