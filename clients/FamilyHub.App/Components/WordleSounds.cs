using Microsoft.JSInterop;
using static FamilyHub.App.Components.WordleModels;

namespace FamilyHub.App.Components;

public partial class DailyWordle
{
    private async Task RevealSounds(string status)
    {
        if (module is null || puzzle?.Guesses.LastOrDefault() is not { } guess) return;
        try { await module.InvokeVoidAsync("reveal", surface, Enumerable.Range(0, guess.Word.Length).Select(column => GuessMark(guess, column)).ToArray(), Ending(status)); }
        catch (Exception error) when (error is JSException or JSDisconnectedException or TaskCanceledException) { }
    }

    // The luckier the win, the bigger its sound, in the steps of the row's glow. A win with the last guess has one of its own.
    private string Ending(string status) => status switch
    {
        "won" when WinLuck == 0 && puzzle?.Guesses.Length == 6 => "lastguess",
        "won" => "win" + (WinLuck + 1),
        "lost" => "wordlost",
        _ => ""
    };
}
