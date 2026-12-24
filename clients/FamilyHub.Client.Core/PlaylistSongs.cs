using System.Globalization;

namespace FamilyHub.Client.Core;

public static class PlaylistSongs
{
    /// <summary>The order the playlist itself has. Its owner can move songs only while it shows.</summary>
    public const string OwnOrder = "Custom order";
    public static bool InOwnOrder(string sort, bool descending) => sort == OwnOrder || sort == "Position" && !descending;

    public static bool PreparationActive(System.Text.Json.JsonElement status) =>
        status.ValueKind == System.Text.Json.JsonValueKind.Object &&
        status.TryGetProperty("state", out var state) && state.ValueKind == System.Text.Json.JsonValueKind.String &&
        (state.GetString() == "running" || (state.GetString() is "done" or "idle" &&
            status.TryGetProperty("download_after_matching", out var next) && next.ValueKind == System.Text.Json.JsonValueKind.True));

    public static string EntryKey(PlaylistTrack entry) => entry.SpotifyUri.Length > 0 ? entry.SpotifyUri
        : entry.RecordingId ?? entry.Artist + "\n" + entry.Title;

    public static MusicTrack CatalogueTrack(PlaylistTrack entry) => new()
    {
        Id = entry.SpotifyUri, Title = entry.Title, Channel = entry.Artist,
        LibraryAlbum = entry.Album, Duration = entry.Duration
    };

    public static IEnumerable<MusicTrack> NewlyPrepared(MusicPlaylist playlist, Func<PlaylistTrack, MusicTrack?> resolve,
        HashSet<string>? included, HashSet<string> queued, bool active)
    {
        foreach (var entry in playlist.Tracks)
        {
            if (included is not null && !included.Contains(EntryKey(entry))) continue;
            if (resolve(entry) is { } track)
            {
                if (queued.Add(track.Id)) yield return track;
            }
            else if (active && entry.State is not ("error" or "review" or "cancelled" or "saved"))
                yield break;
        }
    }

    public static string Album(PlaylistTrack entry, MusicTrack? track) =>
        !string.IsNullOrWhiteSpace(entry.Album) && entry.Album is not ("Selected recordings" or "Unknown album")
            ? entry.Album : track?.LibraryAlbum is { Length: > 0 } album && album != "Selected recordings" ? album : "";

    public static List<int> Positions(MusicPlaylist playlist, Func<PlaylistTrack, MusicTrack?> resolve,
        string search, string sort, bool? descending = null,
        Func<PlaylistTrack, string>? contributor = null)
    {
        var rows = playlist.Tracks.Select((entry, position) => (Entry: entry, Track: resolve(entry), Position: position))
            .Where(row => CultureInfo.CurrentCulture.CompareInfo.IndexOf(
                    (row.Track?.Title ?? row.Entry.Title) + " " + (row.Track?.Channel ?? row.Entry.Artist) + " " + Album(row.Entry, row.Track),
                    search.Trim(), CompareOptions.IgnoreCase | CompareOptions.IgnoreNonSpace) >= 0);
        var reverse = descending ?? (sort == "Date added");
        var names = StringComparer.CurrentCultureIgnoreCase;
        rows = sort switch
        {
            "Position" => Order(rows, row => row.Position, reverse),
            "Title" => Order(rows, row => row.Track?.DisplayTitle ?? row.Entry.Title, reverse, names),
            "Artist" => Order(rows, row => row.Track?.Channel ?? row.Entry.Artist, reverse, names),
            "Album" => Order(rows, row => Album(row.Entry, row.Track), reverse, names),
            "Added by" => Order(rows, row => contributor?.Invoke(row.Entry) ?? row.Entry.AddedBy ?? playlist.OwnerId, reverse, names),
            "Date added" => Order(rows, row => DateTimeOffset.TryParse(row.Entry.AddedAt, out var date) ? date : DateTimeOffset.MinValue, reverse),
            "Duration" => Order(rows, row => row.Track?.Duration ?? row.Entry.Duration, reverse),
            "BPM" => Order(rows, row => row.Track?.Bpm ?? (reverse ? int.MinValue : int.MaxValue), reverse),
            "Key" => Order(rows, row => CamelotIndex(row.Track?.Key) ?? (reverse ? int.MinValue : int.MaxValue), reverse),
            _ => rows
        };
        return rows.Select(row => row.Position).ToList();
    }

    private static IOrderedEnumerable<T> Order<T, TKey>(IEnumerable<T> rows, Func<T, TKey> key, bool reverse, IComparer<TKey>? comparer = null) =>
        reverse ? rows.OrderByDescending(key, comparer) : rows.OrderBy(key, comparer);

    private static int? CamelotIndex(string? key) => key is { Length: 2 or 3 } && key[^1] is 'A' or 'B' &&
        int.TryParse(key.AsSpan(0, key.Length - 1), NumberStyles.None, CultureInfo.InvariantCulture, out var number) && number is >= 1 and <= 12
            ? (number - 1) * 2 + (key[^1] == 'B' ? 1 : 0) : null;
}
