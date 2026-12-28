namespace FamilyHub.App.Components;

// Short Wordle-style pills over the board that fade on their own: warnings for a rejected guess, and New word for a guess
// the player has never typed before.
public partial class DailyWordle
{
    private const int MaxToasts = 3, ToastMilliseconds = 1800, RareToastMilliseconds = 2800;
    private readonly List<(int Id, string Text, string? Look)> toasts = [];
    private int toastId;

    private void Warn(string text)
    {
        shake = true;
        JS.PlayGameSound("notword");
        ShowToast(text);
    }

    private void ShowToast(string text, string? look = null)
    {
        if (toasts.Any(toast => toast.Text == text)) return;
        var id = ++toastId;
        toasts.Add((id, text, look));
        if (toasts.Count > MaxToasts) toasts.RemoveAt(0);
        _ = ExpireToast(id, look?.Contains("is-rare") == true ? RareToastMilliseconds : ToastMilliseconds);
    }

    private async Task ExpireToast(int id, int shown)
    {
        try { await Task.Delay(shown, lifetime.Token); }
        catch (OperationCanceledException) { return; }
        await InvokeAsync(() =>
        {
            if (disposed || toasts.RemoveAll(toast => toast.Id == id) == 0) return;
            StateHasChanged();
        });
    }
}
