using Microsoft.JSInterop;

namespace FamilyHub.App;

/// <summary>
/// A playlist picture from the pictures in an uploaded folder (16 Dec 2026: an album folder's cover was left out
/// of the upload). The chosen folder's own cover wins; otherwise each album folder below it gives one cover, and
/// up to four of them share the picture as a split thumbnail.
/// </summary>
public static class FolderCover
{
    private static readonly string[] Preferred = ["cover", "folder", "front", "albumart", "album"];

    private static int Rank(LocalAudioImage image)
    {
        var name = Path.GetFileNameWithoutExtension(image.Name).ToLowerInvariant();
        var index = Array.FindIndex(Preferred, word => name == word || name.StartsWith(word, StringComparison.Ordinal));
        return index < 0 ? Preferred.Length : index;
    }

    /// <summary>Up to four pictures, in the order they fill the thumbnail.</summary>
    public static IReadOnlyList<LocalAudioImage> Choose(IReadOnlyList<LocalAudioImage>? images)
    {
        if (images is not { Count: > 0 }) return [];
        static LocalAudioImage Best(IEnumerable<LocalAudioImage> folder) =>
            folder.OrderBy(Rank).ThenBy(image => image.Name, StringComparer.OrdinalIgnoreCase).First();
        var root = images.Where(image => image.Folder.Length == 0).ToList();
        if (root.Count == 1 || root.Any(image => Rank(image) < Preferred.Length)) return [Best(root)];
        var folders = images.Where(image => image.Folder.Length > 0)
            .GroupBy(image => image.Folder, StringComparer.OrdinalIgnoreCase)
            .OrderBy(group => group.Key, StringComparer.OrdinalIgnoreCase)
            .Select(Best).Take(4).ToList();
        if (folders.Count > 0) return folders;
        return root.OrderBy(image => image.Name, StringComparer.OrdinalIgnoreCase).Take(4).ToList();
    }

    /// <summary>A 512 px JPEG data URL for the playlist, or null when none of the pictures could be read.</summary>
    public static async Task<string?> ComposeAsync(IJSRuntime js, IReadOnlyList<LocalAudioImage>? images, CancellationToken token)
    {
        var chosen = Choose(images);
        if (chosen.Count == 0) return null;
        var sources = new List<string>();
        foreach (var image in chosen)
        {
            try
            {
                await using var stream = await image.OpenRead(token);
                using var copy = new MemoryStream();
                await stream.CopyToAsync(copy, token);
                var type = Path.GetExtension(image.Name).ToLowerInvariant() switch { ".png" => "image/png", ".webp" => "image/webp", _ => "image/jpeg" };
                sources.Add($"data:{type};base64,{Convert.ToBase64String(copy.ToArray())}");
            }
            catch (Exception error) when (error is IOException or UnauthorizedAccessException or InvalidOperationException) { }
        }
        return sources.Count == 0 ? null : await js.InvokeAsync<string?>("familyhub.composeCover", token, sources);
    }
}
