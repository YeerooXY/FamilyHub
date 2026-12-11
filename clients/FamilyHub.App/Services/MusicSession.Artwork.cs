using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using System.Text.Json.Serialization;
using FamilyHub.Client.Core;

namespace FamilyHub.App.Services;

public sealed partial class MusicSession
{
    public Task<string?> GetArtworkAsync(MusicTrack track, CancellationToken cancellationToken = default) =>
        System.Text.RegularExpressions.Regex.IsMatch(track.Id, "^[A-Za-z0-9_-]{11}$")
            ? GetCachedImageAsync(track.Id, (api, token) => api.GetArtworkAsync(track.Id, token), cancellationToken)
            : Task.FromResult<string?>(null);

    public Task<string?> GetPlaylistArtworkAsync(MusicPlaylist playlist, CancellationToken cancellationToken = default) =>
        string.IsNullOrEmpty(playlist.CoverUrl) ? Task.FromResult<string?>(null)
            : GetCachedImageAsync(playlist.CoverUrl, (api, token) => api.GetImageAsync(playlist.CoverUrl, token), cancellationToken);

    public static string TrackArtworkUrl(string scope, string trackId) => $"fh-art/t/{trackId}?s={scope}";

    /// <summary>An image the server keeps, such as an artist photo, at an address starting with /api/.</summary>
    public static string ArtworkUrl(string scope, string path) => $"fh-art/p?u={Uri.EscapeDataString(path)}&s={scope}";

    public static string PlaylistArtworkUrl(string scope, MusicPlaylist playlist) =>
        $"fh-art/p?u={Uri.EscapeDataString(playlist.CoverUrl)}&v={Uri.EscapeDataString(playlist.CoverSha256)}&s={scope}";

    /// <summary>Image bytes and type for an fh-art address, from the disk cache or the server; null when unavailable.</summary>
    public async Task<(byte[] Data, string Type)?> OpenArtworkAsync(Uri address, CancellationToken cancellationToken = default)
    {
        var path = address.AbsolutePath;
        var query = System.Web.HttpUtility.ParseQueryString(address.Query);
        string? image = null;
        if (path.StartsWith("/fh-art/t/", StringComparison.Ordinal))
        {
            var id = path["/fh-art/t/".Length..];
            if (System.Text.RegularExpressions.Regex.IsMatch(id, "^[A-Za-z0-9_-]{11}$"))
                image = await LoadCachedImageAsync(id, (api, token) => api.GetArtworkAsync(id, token), cancellationToken);
        }
        else if (path == "/fh-art/p" && query["u"] is { } cover && cover.StartsWith("/api/", StringComparison.Ordinal))
            image = await LoadCachedImageAsync(cover, (api, token) => api.GetImageAsync(cover, token), cancellationToken);
        if (image is null) return null;
        var comma = image.IndexOf(',');
        if (comma < 0 || !image.StartsWith("data:", StringComparison.Ordinal)) return null;
        var type = image[5..image.IndexOf(';')];
        return (Convert.FromBase64String(image[(comma + 1)..]), type);
    }

    private string? RecentArtwork(string key)
    {
        lock (recentArtwork)
        {
            if (!recentArtwork.TryGetValue(key, out var node)) return null;
            recentArtworkOrder.Remove(node); recentArtworkOrder.AddFirst(node);
            return node.Value.Value;
        }
    }

    private void RememberArtwork(string key, string value)
    {
        lock (recentArtwork)
        {
            if (recentArtwork.Remove(key, out var old)) recentArtworkOrder.Remove(old);
            recentArtwork[key] = recentArtworkOrder.AddFirst((key, value));
            while (recentArtworkOrder.Count > 120) { recentArtwork.Remove(recentArtworkOrder.Last!.Value.Key); recentArtworkOrder.RemoveLast(); }
        }
    }

    private async Task<string?> GetCachedImageAsync(string identity, Func<FamilyHubApi, CancellationToken, Task<string>> fetch, CancellationToken cancellationToken)
    {
        var memoryKey = accountVersion + ":" + identity;
        if (RecentArtwork(memoryKey) is { } remembered) return remembered;
        var image = await LoadCachedImageAsync(identity, fetch, cancellationToken);
        if (image is not null) RememberArtwork(memoryKey, image);
        return image;
    }

    private async Task<string?> LoadCachedImageAsync(string identity, Func<FamilyHubApi, CancellationToken, Task<string>> fetch, CancellationToken cancellationToken)
    {
        var version = accountVersion;
        var offline = Offline;
        var api = Api;
        if (offline is null) return null;
        var directory = Path.Combine(offline.RootDirectory, "art");
        var key = Convert.ToHexString(SHA256.HashData(Encoding.UTF8.GetBytes(identity)));
        var path = Path.Combine(directory, key + ".txt");
        // Saved covers are read without waiting for network fetches, so a slow or unreachable server never delays or hides them.
        async Task<string?> Saved()
        {
            if (!File.Exists(path) || new FileInfo(path).Length > 2800000) return null;
            try
            {
                var cached = await File.ReadAllTextAsync(path, cancellationToken);
                EnsureCurrent(version);
                return cached.StartsWith("data:image/jpeg;base64,", StringComparison.Ordinal)
                    || cached.StartsWith("data:image/png;base64,", StringComparison.Ordinal)
                    || cached.StartsWith("data:image/webp;base64,", StringComparison.Ordinal) ? cached : null;
            }
            catch (IOException) { return null; }
        }
        if (await Saved() is { } saved) return saved;
        if (!Connected || api is null) return null;
        await artworkLoading.WaitAsync(cancellationToken);
        try
        {
            if (await Saved() is { } fetchedMeanwhile) return fetchedMeanwhile;
            if (!Connected) return null;
            using var timeout = CancellationTokenSource.CreateLinkedTokenSource(cancellationToken);
            timeout.CancelAfter(TimeSpan.FromSeconds(15));
            var artwork = await fetch(api, timeout.Token);
            EnsureCurrent(version);
            Directory.CreateDirectory(directory);
            var temporary = path + "." + Guid.NewGuid().ToString("N") + ".tmp";
            try
            {
                await File.WriteAllTextAsync(temporary, artwork, cancellationToken);
                File.Move(temporary, path, true);
            }
            finally { if (File.Exists(temporary)) File.Delete(temporary); }
            EnsureCurrent(version);
            return artwork;
        }
        catch (Exception error) when (error is IOException or HttpRequestException or FamilyHubApiException) { return null; }
        finally { artworkLoading.Release(); }
    }
}
