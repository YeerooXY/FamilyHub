using System.Text.Json.Serialization;
using System.Text.RegularExpressions;

namespace FamilyHub.Client.Core;

/// <summary>An artist's most played songs, most played first, and the address of their photo on the server.</summary>
public sealed record ArtistSongs
{
    [JsonPropertyName("results")] public List<MusicTrack> Tracks { get; init; } = [];
    [JsonPropertyName("photo")] public string Photo { get; init; } = "";
}

public static partial class ArtistNames
{
    [GeneratedRegex(@"\s*(?:,\s+(?!the\b)|;\s*|\s(?:feat|ft)\.?\s)", RegexOptions.IgnoreCase)]
    private static partial Regex Separator();
    [GeneratedRegex(@"\s+-\s+Topic$", RegexOptions.IgnoreCase)]
    private static partial Regex Channel();

    /// <summary>The main artist of a song's artist text: "Calvin Harris, Dua Lipa" gives "Calvin Harris".</summary>
    public static string First(string text) => Parts(text) is [var first, ..] ? first : "";

    private static string[] Parts(string text) => Separator().Split(Channel().Replace(text.Trim(), ""))
        .Select(part => part.Trim()).Where(part => part.Length > 0).ToArray();

    /// <summary>The artist's songs in a list, including those they share with other artists.</summary>
    public static List<MusicTrack> Songs(IEnumerable<MusicTrack> tracks, string artist)
    {
        var wanted = LibrarySearch.Normalize(artist);
        return wanted.Length == 0 ? [] : tracks.Where(track => LibrarySearch.Normalize(track.Channel) == wanted
            || Parts(track.Channel).Any(part => LibrarySearch.Normalize(part) == wanted)).DistinctBy(track => track.Id).ToList();
    }
}
