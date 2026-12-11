using System.Text.Json.Serialization;

namespace FamilyHub.Client.Core;

/// <summary>A public playlist found on another site.</summary>
public sealed record OnlinePlaylist
{
    [JsonPropertyName("provider")] public string Site { get; init; } = "";
    [JsonPropertyName("url")] public string Url { get; init; } = "";
    [JsonPropertyName("name")] public string Name { get; init; } = "";
    [JsonPropertyName("owner")] public string Owner { get; init; } = "";
    [JsonPropertyName("count")] public int Count { get; init; }
    [JsonPropertyName("cover_url")] public string CoverUrl { get; init; } = "";

    /// <summary>The cover, or a letter tile with the playlist's name.</summary>
    [JsonIgnore] public MusicTrack Cover => new() { Id = "playlist:" + Url, Title = Name, CoverUrl = CoverUrl };

    /// <summary>One list that takes turns between the sites, so each site's best result comes early.</summary>
    public static List<OnlinePlaylist> Mix(IEnumerable<IReadOnlyList<OnlinePlaylist>> sites)
    {
        var lists = sites.ToList();
        return Enumerable.Range(0, lists.Select(list => list.Count).DefaultIfEmpty().Max())
            .SelectMany(place => lists.Where(list => place < list.Count).Select(list => list[place])).ToList();
    }
}

public sealed record OnlinePlaylistList
{
    [JsonPropertyName("results")] public List<OnlinePlaylist> Results { get; init; } = [];
}

/// <summary>The songs of a public playlist. Songs the family has come as library songs.</summary>
public sealed record OnlinePlaylistSongs
{
    [JsonPropertyName("name")] public string Name { get; init; } = "";
    [JsonPropertyName("count")] public int Count { get; init; }
    [JsonPropertyName("results")] public List<MusicTrack> Tracks { get; init; } = [];
}
