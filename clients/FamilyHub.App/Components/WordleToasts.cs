namespace FamilyHub.App.Components;

// Short Wordle-style warnings for a rejected guess: a few stacked pills over the board that fade on their own.
public partial class DailyWordle
{
    private const int MaxToasts = 3, ToastMilliseconds = 1800;
    private readonly List<(int Id, string Text)> toasts = [];
    private int toastId;

    private void Warn(string text)
    {
        shake = true;
        if (toasts.Any(toast => toast.Text == text)) return;
        var id = ++toastId;
        toasts.Add((id, text));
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
