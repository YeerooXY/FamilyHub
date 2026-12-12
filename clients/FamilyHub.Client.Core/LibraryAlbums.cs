using System.Globalization;

namespace FamilyHub.Client.Core;

/// <summary>An album with at least one song in the library. <see cref="Letter"/> is A to Z, or '#' for every other start.</summary>
public sealed record LibraryAlbum(string Name, string Artist, List<MusicTrack> Tracks, string Key, char Letter);

/// <summary>
/// Every album in the family library, for the Albums view in Playlists (owner, 12 Dec 2026). Built from the library already
/// on the device, so no server index is needed: about 13,000 songs group in a few milliseconds.
/// </summary>
public static class LibraryAlbums
{
    public const string VariousArtists = "Various artists";
    // Folder names that were never albums: imports put loose songs under these.
    private static readonly HashSet<string> Placeholders = new(StringComparer.OrdinalIgnoreCase)
        { "Selected recordings", "Unknown album", "mp3", "Unknown", "Various" };
    private static readonly CompareInfo Compare = CultureInfo.InvariantCulture.CompareInfo;
    private const CompareOptions Loose = CompareOptions.IgnoreCase | CompareOptions.IgnoreNonSpace | CompareOptions.IgnoreSymbols;

    /// <summary>
    /// Groups by album name and artist. When three or more artists share an album name and no artist has two of its songs,
    /// it is one compilation by "Various artists"; otherwise a shared name such as Greatest Hits stays one album per artist.
    /// Sorted A to Z first (accents ignored, so Á sits with A), then everything that starts with another script, a digit or a sign.
    /// </summary>
    public static List<LibraryAlbum> Build(IEnumerable<MusicTrack> library)
    {
        var byName = new Dictionary<string, List<MusicTrack>>();
        foreach (var track in library)
        {
            var name = track.LibraryAlbum.Trim();
            if (name.Length == 0 || Placeholders.Contains(name)) continue;
            var key = LibrarySearch.Normalize(name);
            if (key.Length == 0) continue;
            if (!byName.TryGetValue(key, out var list)) byName[key] = list = [];
            list.Add(track);
        }

        var albums = new List<LibraryAlbum>(byName.Count);
        foreach (var (key, tracks) in byName)
        {
            var songs = tracks.DistinctBy(t => t.Id).ToList();
            var artists = ArtistGroups(songs);
            var name = MostCommon(songs.Select(t => t.LibraryAlbum.Trim()));
            if (artists.Count >= 3 && artists.All(group => group.Count == 1))
            {
                albums.Add(new(name, VariousArtists, songs, key + "\n*", LetterOf(name)));
                continue;
            }
            foreach (var group in artists)
            {
                var artist = MainArtist(group);
                albums.Add(new(name, artist, group, key + "\n" + LibrarySearch.Normalize(artist), LetterOf(name)));
            }
        }
        albums.Sort(Order);
        return albums;
    }

    /// <summary>A to Z first, then other scripts; within each, by name and then by artist.</summary>
    public static int Order(LibraryAlbum a, LibraryAlbum b)
    {
        var latin = (a.Letter == '#').CompareTo(b.Letter == '#');
        if (latin != 0) return latin;
        var byName = Compare.Compare(a.Name, b.Name, Loose);
        return byName != 0 ? byName : Compare.Compare(a.Artist, b.Artist, Loose);
    }

    /// <summary>The first letter with accents removed: 'A' to 'Z', or '#' for Cyrillic, digits and anything else.</summary>
    public static char LetterOf(string name)
    {
        foreach (var letter in name.Normalize(System.Text.NormalizationForm.FormD))
        {
            if (CharUnicodeInfo.GetUnicodeCategory(letter) == UnicodeCategory.NonSpacingMark) continue;
            if (!char.IsLetterOrDigit(letter)) continue;
            var upper = char.ToUpperInvariant(letter);
            return upper is >= 'A' and <= 'Z' ? upper : '#';
        }
        return '#';
    }

    /// <summary>Albums whose name or artist contains every word of the search, accents and case ignored.</summary>
    public static IEnumerable<LibraryAlbum> Search(IEnumerable<LibraryAlbum> albums, string query)
    {
        var words = LibrarySearch.Normalize(query).Split(' ', StringSplitOptions.RemoveEmptyEntries);
        if (words.Length == 0) return albums;
        return albums.Where(album =>
        {
            var text = LibrarySearch.Normalize(album.Name + " " + album.Artist);
            return words.All(word => text.Contains(word, StringComparison.Ordinal));
        });
    }

    private static readonly string[] CreditSeparators = [", ", " & ", " feat. ", " Feat. ", " ft. ", " Ft. ", " x ", " X ", "; ", " / "];

    /// <summary>The names in one artist credit: "Mehringer, sosehol" is Mehringer and sosehol.</summary>
    public static IEnumerable<string> Credits(string channel) =>
        channel.Split(CreditSeparators, StringSplitOptions.RemoveEmptyEntries | StringSplitOptions.TrimEntries)
            .Select(LibrarySearch.Normalize).Where(name => name.Length > 0).DefaultIfEmpty(LibrarySearch.Normalize(channel));

    /// <summary>
    /// Songs of one album name whose credits share an artist are one album: "Mehringer" and "Mehringer, sosehol" belong
    /// together (12 Dec 2026, owner: the same album showed several times). Credits that share nobody stay apart.
    /// </summary>
    private static List<List<MusicTrack>> ArtistGroups(List<MusicTrack> songs)
    {
        var parent = Enumerable.Range(0, songs.Count).ToArray();
        int Find(int i) { while (parent[i] != i) i = parent[i] = parent[parent[i]]; return i; }
        var owner = new Dictionary<string, int>();
        for (var i = 0; i < songs.Count; i++)
            foreach (var credit in Credits(songs[i].Channel))
                if (owner.TryGetValue(credit, out var other)) parent[Find(i)] = Find(other);
                else owner[credit] = i;
        return songs.Select((song, i) => (song, root: Find(i))).GroupBy(x => x.root).Select(g => g.Select(x => x.song).ToList()).ToList();
    }

    /// <summary>The shortest credit, so the main artist shows rather than a list with guests; the commonest breaks a tie.</summary>
    private static string MainArtist(List<MusicTrack> songs) =>
        songs.Select(t => t.Channel.Trim()).Where(c => c.Length > 0).GroupBy(c => c)
            .OrderBy(g => g.Key.Length).ThenByDescending(g => g.Count()).ThenBy(g => g.Key, StringComparer.Ordinal)
            .Select(g => g.Key).FirstOrDefault() ?? "";

    private static string MostCommon(IEnumerable<string> values) =>
        values.Where(v => v.Length > 0).GroupBy(v => v).OrderByDescending(g => g.Count()).ThenBy(g => g.Key, StringComparer.Ordinal)
            .Select(g => g.Key).FirstOrDefault() ?? "";
}
