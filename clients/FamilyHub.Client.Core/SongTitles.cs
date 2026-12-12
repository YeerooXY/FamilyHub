using System.Collections.Concurrent;
using System.Text.RegularExpressions;

namespace FamilyHub.Client.Core;

/// <summary>Song titles as the screens show them: without upload descriptions such as "(Official Video) 1080p" or the
/// artist's own name in front. The stored title stays as it is.</summary>
public static partial class SongTitles
{
    private const string Noise = @"(?:(?:the\s+)?official\s+)?(?:music\s+|lyrics?\s+)?(?:video|audio|visuali[sz]er)(?:\s+(?:hd|hq|4k))?|official|(?:with\s+|official\s+)?lyrics?"
        + @"|original\s+mix|(?:full\s+)?(?:hd|hq|uhd|4k)(?:\s+(?:video|audio|quality|1080p))?|(?:1080|720|480|2160|1440)p(?:\s+(?:hd|hq))?"
        + @"|\d{3}\s*kbps(?:\s+(?:hd|hq))?|(?:high|best)\s+(?:audio\s+)?quality(?:\s+available)?";
    // A bracketed description anywhere, or one at the end behind a dash or bare: "Song 1080p", "Song - Official Video".
    [GeneratedRegex(@"\s*(?:\(\s*(?:" + Noise + @")\s*\)|\[\s*(?:" + Noise + @")\s*\])", RegexOptions.IgnoreCase)]
    private static partial Regex Bracketed();
    [GeneratedRegex(@"(?:\s+[-–—|]\s+(?:" + Noise + @")|\s+(?:hd|hq|4k|(?:1080|720|480|2160|1440)p|\d{3}\s*kbps|official\s+(?:music\s+|lyrics?\s+)?(?:video|audio)))\s*$", RegexOptions.IgnoreCase)]
    private static partial Regex Trailing();
    [GeneratedRegex(@"^(.+?)\s+[-–—]\s+(.+)$", RegexOptions.Singleline)]
    private static partial Regex Prefix();

    private static readonly ConcurrentDictionary<(string, string), string> Known = new();

    public static string Display(string? title, string? artist = "")
    {
        // Saved search results can lack a channel or title (YouTube uploads without one); show what is there.
        title ??= "";
        artist ??= "";
        if (Known.TryGetValue((title, artist), out var known)) return known;
        if (Known.Count > 50_000) Known.Clear();
        return Known[(title, artist)] = Clean(title, artist);
    }

    private static string Clean(string title, string artist)
    {
        var text = Keep(title.Trim(), Bracketed().Replace(title, "").Trim());
        for (var i = 0; i < 4 && Trailing().Match(text) is { Success: true, Index: > 0 } end; i++) text = Keep(text, text[..end.Index].Trim());
        var names = new[] { LibrarySearch.Normalize(artist), LibrarySearch.Normalize(ArtistNames.First(artist)) };
        for (var i = 0; i < 2 && Prefix().Match(text) is { Success: true } split && names.Contains(LibrarySearch.Normalize(split.Groups[1].Value)); i++)
            text = Keep(text, split.Groups[2].Value.Trim());
        return text.Length > 0 ? text : title;
    }

    // A song may be called "Official" or "4K": a title that would lose every letter stays.
    private static string Keep(string before, string after) => after.Any(char.IsLetterOrDigit) ? after : before;
}
