namespace FamilyHub.App.Services;

/// <summary>Copies a key. Android shows what was copied at the edge of the screen; marked as sensitive, only dots stand there.</summary>
public static class SecretCopy
{
    public static Task CopyAsync(string text)
    {
#if ANDROID
        var clip = Android.Content.ClipData.NewPlainText("FamilyHub", text)!;
        // The name works on older versions too, which ignore it.
        var extras = new Android.OS.PersistableBundle();
        extras.PutBoolean("android.content.extra.IS_SENSITIVE", true);
        clip.Description!.Extras = extras;
        ((Android.Content.ClipboardManager)Android.App.Application.Context.GetSystemService(Android.Content.Context.ClipboardService)!).PrimaryClip = clip;
        return Task.CompletedTask;
#else
        return Clipboard.Default.SetTextAsync(text);
#endif
    }
}
