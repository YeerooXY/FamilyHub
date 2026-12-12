using System.Globalization;
using System.Text;
using System.Text.Json;
using System.Text.Json.Serialization;

namespace FamilyHub.Client.Core;

/// <summary>A library album as the server's background job found it: release type, song count and cover.</summary>
public sealed record CatalogueMatch(string Kind, int Total, string Cover);

/// <summary>Matches by album key, and the albums the family marked complete.</summary>
public sealed record AlbumCatalogue(IReadOnlyDictionary<string, CatalogueMatch> Albums, IReadOnlySet<string> Complete);

/// <summary>An album from the Albums search, which may have no song in the library.</summary>
public sealed record CatalogueAlbum(
    [property: JsonPropertyName("id")] string Id, [property: JsonPropertyName("name")] string Name,
    [property: JsonPropertyName("artist")] string Artist, [property: JsonPropertyName("cover")] string Cover,
    [property: JsonPropertyName("total")] int Total);

/// <summary>Progress of Get album: searching, downloading (with percent), importing, songs (one by one) or done.</summary>
public sealed record AlbumRequestState([property: JsonPropertyName("state")] string State, [property: JsonPropertyName("percent")] int Percent = 0)
{
    public bool Active => State is "searching" or "downloading" or "importing";
}

/// <summary>
/// Applies the server's album catalogue to the Albums view (owner, 12 Dec 2026): covers for albums without artwork, the
/// whole album's song count, singles hidden, and one-song albums that neither Deezer nor MusicBrainz knows hidden too.
/// </summary>
public static class LibraryAlbumCatalogue
{
    /// <summary>Letters and digits without accents, lower case; the server's album_sources.loose gives the same key.</summary>
    public static string Loose(string? value)
    {
        var text = new StringBuilder();
        foreach (var c in (value ?? "").Normalize(NormalizationForm.FormKD).ToLowerInvariant())
        {
            var category = CharUnicodeInfo.GetUnicodeCategory(c);
            if (category is UnicodeCategory.UppercaseLetter or UnicodeCategory.LowercaseLetter or UnicodeCategory.TitlecaseLetter
                or UnicodeCategory.OtherLetter or UnicodeCategory.DecimalDigitNumber or UnicodeCategory.LetterNumber or UnicodeCategory.OtherNumber)
                text.Append(c);
        }
        return text.ToString();
    }

    public static string Key(string album, string artist) => Loose(album) + "\n" + Loose(artist);

    public static AlbumCatalogue Parse(JsonElement root)
    {
        var albums = new Dictionary<string, CatalogueMatch>(StringComparer.Ordinal);
        if (root.TryGetProperty("albums", out var rows) && rows.ValueKind == JsonValueKind.Object)
            foreach (var row in rows.EnumerateObject())
            {
                if (row.Value.ValueKind != JsonValueKind.Array || row.Value.GetArrayLength() < 3) continue;
                var kind = row.Value[0].ValueKind == JsonValueKind.String ? row.Value[0].GetString() ?? "" : "";
                var total = row.Value[1].ValueKind == JsonValueKind.Number && row.Value[1].TryGetInt32(out var n) ? n : 0;
                var cover = row.Value[2].ValueKind == JsonValueKind.String ? row.Value[2].GetString() ?? "" : "";
                albums[row.Name] = new(kind, total, cover.StartsWith("/api/", StringComparison.Ordinal) ? cover : "");
            }
        var complete = new HashSet<string>(StringComparer.Ordinal);
        if (root.TryGetProperty("complete", out var marks) && marks.ValueKind == JsonValueKind.Array)
            foreach (var mark in marks.EnumerateArray())
                if (mark.ValueKind == JsonValueKind.String) complete.Add(mark.GetString()!);
        return new(albums, complete);
    }

    /// <summary>The keys the server stores for an album: its name and artist, and each song's album and main artist.</summary>
    public static IEnumerable<string> Keys(LibraryAlbum album, HashSet<string> labels)
    {
        yield return Key(album.Name, album.Artist);
        foreach (var track in album.Tracks)
        {
            var credit = LibraryAlbums.CreditOf(track, labels);
            var first = credit.Split(LibraryAlbums.CreditSeparators, StringSplitOptions.TrimEntries)[0];
            yield return Key(track.LibraryAlbum, first);
        }
    }

    public static List<LibraryAlbum> Apply(List<LibraryAlbum> albums, AlbumCatalogue? catalogue, HashSet<string> labels)
    {
        if (catalogue is null) return albums;
        var shown = new List<LibraryAlbum>(albums.Count);
        foreach (var album in albums)
        {
            var keys = Keys(album, labels).Distinct().ToList();
            if (keys.Any(catalogue.Complete.Contains)) { shown.Add(album with { Total = album.Tracks.Count }); continue; }
            var found = keys.Select(key => catalogue.Albums.GetValueOrDefault(key)).OfType<CatalogueMatch>().ToList();
            var match = found.FirstOrDefault(m => m.Kind.Length > 0);
            if (match is { Kind: "single" }) continue;
            // A one-song album that both catalogues were asked about and neither knows: nothing more can be fetched.
            if (match is null && found.Count > 0 && album.Tracks.Count == 1) continue;
            shown.Add(match is null ? album : album with { Total = Math.Max(match.Total, album.Tracks.Count), Cover = match.Cover });
        }
        return shown;
    }
}

/// <summary>What an album page call names: a library song of the album, or the Deezer id of a searched album.</summary>
public sealed record AlbumAnchor(string? RecordingId, string? DeezerId)
{
    public static AlbumAnchor Of(string recordingId) => new(recordingId, null);
    public static AlbumAnchor Of(LibraryAlbum album) => album.DeezerId.Length > 0 ? new(null, album.DeezerId) : new(album.Tracks[0].Id, null);
}

/// <summary>
/// A cover-only entry at the front of an album's song list: it carries the catalogue cover for albums without artwork,
/// and the Deezer id of an album found by the Albums search. It is never listed or played.
/// </summary>
public static class AlbumMarker
{
    private const string Prefix = "album-art:";

    public static MusicTrack Cover(string name, string artist, string cover, string deezerId = "") =>
        new() { Id = Prefix + deezerId, Title = name, Channel = artist, LibraryAlbum = name, CoverUrl = cover };

    public static bool Is(MusicTrack track) => track.Id.StartsWith(Prefix, StringComparison.Ordinal);

    public static List<MusicTrack> Songs(List<MusicTrack> tracks) => tracks.Where(t => !Is(t)).ToList();

    public static AlbumAnchor Anchor(List<MusicTrack> tracks) =>
        tracks.FirstOrDefault(t => Is(t) && t.Id.Length > Prefix.Length) is { } marker
            ? new(null, marker.Id[Prefix.Length..]) : new(Songs(tracks)[0].Id, null);

    /// <summary>The list an album card opens: the marker first when it adds a cover or names a searched album.</summary>
    public static List<MusicTrack> Opened(LibraryAlbum album, bool songsHaveArtwork) =>
        album.DeezerId.Length > 0 ? [Cover(album.Name, album.Artist, album.Cover, album.DeezerId)]
        : album.Cover.Length > 0 && !songsHaveArtwork ? [Cover(album.Name, album.Artist, album.Cover), .. album.Tracks] : album.Tracks;
}
