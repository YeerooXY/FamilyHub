namespace FamilyHub.App.Components;

// Short Wordle-style pills over the board that fade on their own: warnings for a rejected guess, and New word for a guess
// the player has never typed before.
public partial class DailyWordle
{
    private const int MaxToasts = 3, ToastMilliseconds = 1800;
    private readonly List<(int Id, string Text, bool Found)> toasts = [];
    private int toastId;

    private void Warn(string text)
    {
        shake = true;
        JS.PlayGameSound("notword");
        ShowToast(text, false);
    }

    private void ShowToast(string text, bool found)
    {
        if (toasts.Any(toast => toast.Text == text)) return;
        var id = ++toastId;
        toasts.Add((id, text, found));
        if (toasts.Count > MaxToasts) toasts.RemoveAt(0);
        _ = ExpireToast(id);
    }

    private async Task ExpireToast(int id)
    {
        try { await Task.Delay(ToastMilliseconds, lifetime.Token); }
        catch (OperationCanceledException) { return; }
        await InvokeAsync(() =>
        {
            if (disposed || toasts.RemoveAll(toast => toast.Id == id) == 0) return;
            StateHasChanged();
        });
    }
}
