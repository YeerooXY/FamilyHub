using FamilyHub.Client.Core;
using Microsoft.Maui.ApplicationModel.DataTransfer;

namespace FamilyHub.App.Services;

/// <summary>Hands a finished recipe over (1 Jan 2027): phones open their own share window, Windows saves files to Downloads and
/// copies text.</summary>
public static class RecipeDelivery
{
#if WINDOWS
    public static bool Shares => false;
#else
    public static bool Shares => true;
#endif

    /// <summary>The saved file's name, or null where the phone's share window took it.</summary>
    public static async Task<string?> FileAsync(string title, string kind, byte[] data)
    {
        var name = NameOf(title) + "." + kind;
        using var content = new ByteArrayContent(data);
#if WINDOWS
        var folder = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.UserProfile), "Downloads");
        Directory.CreateDirectory(folder);
        return Path.GetFileName(await FileDownload.SaveNewAsync(folder, name, content, default));
#else
        // One folder that starts empty each time, so copies do not pile up on the phone.
        var folder = Path.Combine(Microsoft.Maui.Storage.FileSystem.CacheDirectory, "recipe-share");
        if (Directory.Exists(folder)) Directory.Delete(folder, true);
        Directory.CreateDirectory(folder);
        var file = await FileDownload.SaveNewAsync(folder, name, content, default);
        await Share.Default.RequestAsync(new ShareFileRequest { Title = title, File = new ShareFile(file, kind == "pdf" ? "application/pdf" : "image/jpeg") });
        return null;
#endif
    }

    /// <summary>True when the text was copied, false where the phone's share window took it.</summary>
    public static async Task<bool> TextAsync(string title, string text)
    {
#if WINDOWS
        await Clipboard.Default.SetTextAsync(text);
        return true;
#else
        await Share.Default.RequestAsync(new ShareTextRequest { Title = title, Text = text });
        return false;
#endif
    }

    private static string NameOf(string title)
    {
        var plain = new string(title.Select(letter => char.IsControl(letter) || "<>:\"/\\|?*.".Contains(letter) ? ' ' : letter).ToArray()).Trim(' ', '-');
        plain = plain.Length > 80 ? plain[..80].Trim() : plain;
        return plain.Length == 0 ? "recipe" : plain;
    }
}
