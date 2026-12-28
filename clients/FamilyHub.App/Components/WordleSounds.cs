using FamilyHub.Client.Core;
using Microsoft.JSInterop;
using static FamilyHub.App.Components.WordleModels;

namespace FamilyHub.App.Components;

public partial class DailyWordle
{
    private async Task RevealSounds(string status)
    {
        if (module is null || puzzle?.Guesses.LastOrDefault() is not { } guess) return;
        try
        {
            await module.InvokeVoidAsync("reveal", surface, Enumerable.Range(0, guess.Word.Length).Select(column => GuessMark(guess, column)).ToArray(), Ending(status));
            if (status == "playing" && LastGrade() is { } graded) { var kind = await graded; if (!disposed) await module.InvokeVoidAsync("grade", kind); }
        }
        catch (Exception error) when (error is JSException or JSDisconnectedException or TaskCanceledException) { }
    }

    // The badge the newest guess will get, worked out while its tiles turn. Without the answer on the device there is none yet.
    private Task<string>? LastGrade()
    {
        if (puzzle is not { LocalSolution: { } answer } now) return null;
        var guesses = now.Guesses.Select(guess => (guess.Word, WordleGrades.Colours(guess.Marks))).ToArray();
        var opener = practice ? null : now.Opener;
        return Task.Run(() => Grades.Value.Grade(guesses, answer, opener)[^1].Kind);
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
