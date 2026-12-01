using System.Globalization;
using System.Text;

namespace FamilyHub.Client.Core;

public sealed record ArtistMatch(string Name, List<MusicTrack> Tracks);
public sealed record AlbumMatch(string Name, string Artist, List<MusicTrack> Tracks);

public sealed record LibraryMatches(IReadOnlyList<ArtistMatch> Artists, IReadOnlyList<AlbumMatch> Albums)
{
    public static readonly LibraryMatches None = new([], []);
    public bool Any => Artists.Count > 0 || Albums.Count > 0;
}

/// <summary>
/// Finds artists and albums in the family library that a search names, so the search can offer an artist mix
/// (only their songs) and a playable album before the song list.
/// </summary>
public static class LibrarySearch
{
    private static readonly HashSet<string> PlaceholderAlbums = new(StringComparer.OrdinalIgnoreCase) { "Selected recordings", "Unknown album" };

    public static LibraryMatches Find(IEnumerable<MusicTrack> library, string query, int limit = 2)
    {
        var wanted = Normalize(query);
        if (wanted.Length < 2) return LibraryMatches.None;
        var words = wanted.Split(' ', StringSplitOptions.RemoveEmptyEntries);

        var artists = library.Where(track => track.Channel.Length > 0)
            .GroupBy(track => Normalize(track.Channel))
            .Where(group => group.Key.Length > 0 && Matches(group.Key, words))
            .Select(group => (Key: group.Key, Tracks: group.DistinctBy(track => track.Id).ToList()))
            .Where(entry => entry.Tracks.Count >= 2)
            .OrderBy(entry => Rank(entry.Key, wanted)).ThenByDescending(entry => entry.Tracks.Count)
            .Take(limit)
            .Select(entry => new ArtistMatch(entry.Tracks.GroupBy(track => track.Channel).OrderByDescending(name => name.Count()).First().Key, entry.Tracks))
            .ToList();

        var albums = library.Where(track => track.LibraryAlbum.Length > 0 && !PlaceholderAlbums.Contains(track.LibraryAlbum))
            .GroupBy(track => (track.LibraryAlbum, track.Channel))
            .Where(group => Matches(Normalize(group.Key.LibraryAlbum), words))
            .Select(group => (Name: group.Key.LibraryAlbum, Artist: group.Key.Channel, Tracks: group.DistinctBy(track => track.Id).ToList()))
            .Where(entry => entry.Tracks.Count >= 2)
            .OrderBy(entry => Rank(Normalize(entry.Name), wanted)).ThenByDescending(entry => entry.Tracks.Count)
            .Take(limit)
            .Select(entry => new AlbumMatch(entry.Name, entry.Artist, entry.Tracks))
            .ToList();

        return artists.Count == 0 && albums.Count == 0 ? LibraryMatches.None : new LibraryMatches(artists, albums);
    }

    // Every typed word must appear in the name.
    private static bool Matches(string name, string[] words) => words.All(word => name.Contains(word, StringComparison.Ordinal));
    // An exact name beats a name that starts with the search, which beats a name that contains it.
    private static int Rank(string name, string wanted) => name == wanted ? 0 : name.StartsWith(wanted, StringComparison.Ordinal) ? 1 : 2;

    /// <summary>Lower case without accents or punctuation, with single spaces.</summary>
    public static string Normalize(string value)
    {
        var builder = new StringBuilder(value.Length);
        var space = true;
        foreach (var letter in value.Normalize(NormalizationForm.FormD))
        {
            if (CharUnicodeInfo.GetUnicodeCategory(letter) == UnicodeCategory.NonSpacingMark) continue;
            if (char.IsLetterOrDigit(letter)) { builder.Append(char.ToLowerInvariant(letter)); space = false; }
            else if (!space) { builder.Append(' '); space = true; }
        }
        return builder.ToString().TrimEnd();
    }
}
