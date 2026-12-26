using Microsoft.JSInterop;

namespace FamilyHub.App.Components;

/// <summary>Plays a game sound by its name in game-sounds.js. One that cannot play is skipped.</summary>
public static class GameSounds
{
    public static async void PlayGameSound(this IJSRuntime js, string name, int afterMs = 0)
    {
        try { await js.InvokeVoidAsync("gameSounds.play", name, afterMs); }
        catch (Exception) { }
    }
}
