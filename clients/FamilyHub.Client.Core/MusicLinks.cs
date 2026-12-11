using System.Text.RegularExpressions;

namespace FamilyHub.Client.Core;

/// <summary>Recognizes pasted links by the same rule as the server (music_web/playlist/link_playlists.detect); the server checks again.</summary>
public static partial class MusicLinks
{
    public static readonly string[] Sites = ["spotify", "youtube", "soundcloud", "deezer"];

    /// <summary>A site's name as people know it.</summary>
    public static string SiteName(string? site) => site switch { "spotify" => "Spotify", "youtube" => "YouTube", "soundcloud" => "SoundCloud", "deezer" => "Deezer", _ => "" };

    /// <summary>The site of one playlist or album link, or the video links when everything pasted is a YouTube video.</summary>
    public static (string? Site, List<string> Videos) Read(string pasted)
    {
        var links = pasted.Split((char[]?)null, StringSplitOptions.RemoveEmptyEntries);
        var videos = links.Select(Video).ToList();
        if (videos.Count > 0 && videos.All(video => video is not null))
            return ("youtube", videos.OfType<string>().Distinct().Take(200).ToList());
        return (links.Length == 1 ? Site(links[0]) : null, []);
    }

    public static string? Site(string link)
    {
        if (!Uri.TryCreate(link, UriKind.Absolute, out var uri) || uri.Scheme != "https" || uri.UserInfo.Length > 0 || !uri.IsDefaultPort) return null;
        return uri.Host.ToLowerInvariant() switch
        {
            "open.spotify.com" => "spotify",
            "www.youtube.com" or "youtube.com" or "music.youtube.com" or "youtu.be" => "youtube",
            "soundcloud.com" or "www.soundcloud.com" or "m.soundcloud.com" => "soundcloud",
            "www.deezer.com" or "deezer.com" or "link.deezer.com" => "deezer",
            _ => null
        };
    }

    // A link that also names a playlist is a playlist link.
    private static string? Video(string link)
    {
        if (Site(link) != "youtube") return null;
        var uri = new Uri(link);
        if (PlaylistQuery().IsMatch(uri.Query)) return null;
        var match = uri.Host.Equals("youtu.be", StringComparison.OrdinalIgnoreCase) ? ShortPath().Match(uri.AbsolutePath)
            : uri.AbsolutePath == "/watch" ? WatchQuery().Match(uri.Query) : VideoPath().Match(uri.AbsolutePath);
        return match.Success ? "https://www.youtube.com/watch?v=" + match.Groups[1].Value : null;
    }

    [GeneratedRegex(@"[?&]list=")] private static partial Regex PlaylistQuery();
    [GeneratedRegex(@"^/([A-Za-z0-9_-]{11})/?$")] private static partial Regex ShortPath();
    [GeneratedRegex(@"^/(?:shorts|live)/([A-Za-z0-9_-]{11})/?$")] private static partial Regex VideoPath();
    [GeneratedRegex(@"[?&]v=([A-Za-z0-9_-]{11})(?:&|$)")] private static partial Regex WatchQuery();
}
