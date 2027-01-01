using FamilyHub.App.Services;
using Microsoft.JSInterop;

namespace FamilyHub.App.Components;

// The board over the whole screen of a PC (owner, 1 Jan 2027: it was small and hard to see). The window goes to full screen with it,
// and comes back with it unless the whole app was in full screen before.
public partial class SudokuView
{
    private bool full, turning;
    private string FullLabel => L[full ? "Exit full screen (F)" : "Full screen (F)"].Value;

    [JSInvokable]
    public Task Full() => InvokeAsync(ToggleFull);

    private async Task ToggleFull()
    {
        if (disposed || turning) return;
        turning = true;
        try
        {
            var on = !full;
            await FillScreen(on);
            if (disposed) { await FillScreen(false); return; }
            full = on;
            announcement = L[full ? "Full screen on" : "Full screen off"].Value;
            StateHasChanged();
        }
        finally { turning = false; }
    }

#if WINDOWS
    private async Task FillScreen(bool on)
    {
        try
        {
            await Microsoft.Maui.ApplicationModel.MainThread.InvokeOnMainThreadAsync(() => WindowsWindowChrome.SetMovieFullscreen(on));
            await JS.InvokeVoidAsync("familyhub.refreshChrome");
        }
        catch (Exception error) when (error is JSException or JSDisconnectedException or System.Runtime.InteropServices.COMException) { }
    }
#else
    private static Task FillScreen(bool on) => Task.CompletedTask;
#endif
}
