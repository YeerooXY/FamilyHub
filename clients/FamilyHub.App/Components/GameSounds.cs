using Microsoft.JSInterop;

namespace FamilyHub.App.Components;

/// <summary>Plays a game sound by its name in game-sounds.js. One that cannot play is skipped.</summary>
public static class GameSounds
{
    public static async void PlayGameSound(this IJSRuntime js, string name, int afterMs = 0, double pitch = 0)
    {
        try { await js.InvokeVoidAsync("gameSounds.play", name, afterMs, pitch); }
        catch (Exception) { }
    }

    // Wordle's five tiles climb a scale while a word is typed, and step back down as it is deleted.
    private static readonly int[] Steps = [0, 2, 4, 7, 9];
    public static void PlayTile(this IJSRuntime js, string name, int column) =>
        js.PlayGameSound(name, 0, Math.Pow(2, Steps[Math.Clamp(column, 0, 4)] / 12.0));
}
