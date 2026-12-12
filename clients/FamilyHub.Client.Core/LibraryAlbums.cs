using System.Globalization;

namespace FamilyHub.Client.Core;

/// <summary>An album with at least one song in the library. <see cref="Letter"/> is A to Z, or '#' for every other start.</summary>
public sealed record LibraryAlbum(string Name, string Artist, List<MusicTrack> Tracks, string Key, char Letter)
{
    /// <summary>Songs on the whole album from Deezer or MusicBrainz; 0 when unknown.</summary>
    public int Total { get; init; }
    /// <summary>The catalogue cover, a server address, for albums whose songs have no artwork.</summary>
    public string Cover { get; init; } = "";
    /// <summary>An album from the Albums search that is not in the library: its Deezer id.</summary>
    public string DeezerId { get; init; } = "";
}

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
        var all = library as IReadOnlyCollection<MusicTrack> ?? library.ToList();
        var labels = LabelChannels(all);
        string Credit(MusicTrack track) => CreditOf(track, labels);
        var byName = new Dictionary<string, List<MusicTrack>>();
        foreach (var track in all)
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
            if (IsSingle(key, songs)) continue;
            var artists = ArtistGroups(songs, Credit);
            var name = MostCommon(songs.Select(t => t.LibraryAlbum.Trim()));
            if (artists.Count >= 3 && artists.All(group => group.Count == 1))
            {
                albums.Add(new(name, VariousArtists, songs, key + "\n*", LetterOf(name)));
                continue;
            }
            foreach (var group in artists)
            {
                var artist = MainArtist(group, Credit);
                albums.Add(new(name, artist, group, key + "\n" + LibrarySearch.Normalize(artist), LetterOf(name)));
            }
        }
        albums = MergeSpellings(albums, Credit);
        albums.Sort(Order);
        return albums;
    }

    /// <summary>
    /// A single is not an album (owner, 12 Dec 2026): a name ending in "Single", or one song whose album is its own title
    /// ("Afraid of the Dark - Single", a video's song filed under its own name).
    /// </summary>
    private static bool IsSingle(string key, List<MusicTrack> songs) =>
        key.EndsWith(" single", StringComparison.Ordinal) || songs.Count == 1 && (LibrarySearch.Normalize(songs[0].Title) == key
            || LibrarySearch.Normalize(TitleOnly(songs[0].Title)) == key);

    /// <summary>
    /// One album saved under spellings that differ by a lost accent or an edition word ("A Csillagok Háborognak",
    /// "A Csillagok H Borognak", "A Csillagok Haborognak - Archívum") is one album: same artist, names one letter apart or
    /// one name plus up to two words without digits. Numbers keep Part 1 and Part 2, or Vol 2, apart.
    /// </summary>
    private static List<LibraryAlbum> MergeSpellings(List<LibraryAlbum> albums, Func<MusicTrack, string> credit)
    {
        var merged = new List<LibraryAlbum>(albums.Count);
        foreach (var group in albums.GroupBy(a => a.Artist == VariousArtists ? "\n*" : LibrarySearch.Normalize(a.Artist)))
        {
            var list = group.ToList();
            if (list.Count == 1 || group.Key == "\n*") { merged.AddRange(list); continue; }
            var keys = list.Select(a => LibrarySearch.Normalize(a.Name)).ToList();
            var parent = Enumerable.Range(0, list.Count).ToArray();
            int Find(int i) { while (parent[i] != i) i = parent[i] = parent[parent[i]]; return i; }
            for (var i = 0; i < list.Count; i++)
                for (var j = i + 1; j < list.Count; j++)
                    if (SameAlbumName(keys[i], keys[j])) parent[Find(j)] = Find(i);
            foreach (var family in Enumerable.Range(0, list.Count).GroupBy(Find))
            {
                // The plain name names the merged album ("Invaders Must Die", not "... [Bonus Tracks]"); then the most songs.
                var parts = family.Select(i => (album: list[i], key: keys[i]))
                    .OrderByDescending(p => keys.Count(other => other.StartsWith(p.key + " ", StringComparison.Ordinal)))
                    .ThenByDescending(p => p.album.Tracks.Count).Select(p => p.album).ToList();
                if (parts.Count == 1) { merged.Add(parts[0]); continue; }
                var tracks = parts.SelectMany(a => a.Tracks).DistinctBy(t => t.Id).ToList();
                merged.Add(parts[0] with { Tracks = tracks, Artist = MainArtist(tracks, credit) });
            }
        }
        return merged;
    }

    private static readonly System.Text.RegularExpressions.Regex Roman = new("^(?:i{1,3}|iv|vi{0,3}|ix|x)$");

    internal static bool SameAlbumName(string a, string b)
    {
        if (a.Length > b.Length) (a, b) = (b, a);
        if (new string(a.Where(char.IsDigit).ToArray()) != new string(b.Where(char.IsDigit).ToArray())) return false;
        // Part I and Part II are two albums, like Part 1 and Part 2.
        var wordsA = a.Split(' '); var wordsB = b.Split(' ');
        if (wordsA.Except(wordsB).Concat(wordsB.Except(wordsA)).Any(Roman.IsMatch)) return false;
        var tightA = a.Replace(" ", "", StringComparison.Ordinal);
        var tightB = b.Replace(" ", "", StringComparison.Ordinal);
        if (tightA == tightB) return true;
        if (tightA.Length > tightB.Length) (tightA, tightB) = (tightB, tightA);
        if (tightA.Length >= 8 && tightB.Length - tightA.Length <= 1 && WithinOneEdit(tightA, tightB)) return true;
        return a.Length >= 6 && b.StartsWith(a + " ", StringComparison.Ordinal)
            && b[(a.Length + 1)..].Split(' ', StringSplitOptions.RemoveEmptyEntries).Length <= 2;
    }

    // a is not longer than b.
    private static bool WithinOneEdit(string a, string b)
    {
        int i = 0, j = 0, edits = 0;
        while (i < a.Length && j < b.Length)
        {
            if (a[i] == b[j]) { i++; j++; continue; }
            if (++edits > 1) return false;
            if (a.Length == b.Length) i++;
            j++;
        }
        return edits + (b.Length - j) + (a.Length - i) <= 1;
    }

    /// <summary>"Spor - Count My Blessings" is the song "Count My Blessings".</summary>
    private static string TitleOnly(string title)
    {
        var dash = title.IndexOf(" - ", StringComparison.Ordinal);
        return dash > 0 ? title[(dash + 3)..] : title;
    }

    private static readonly System.Text.RegularExpressions.Regex LabelWords =
        new(@"\b(?:music|records|recordings|drum (?:and )?bass|dnb|tv|official|channel|label|sounds|entertainment)\b");

    private static string? TitleHead(MusicTrack track)
    {
        var dash = track.Title.IndexOf(" - ", StringComparison.Ordinal);
        if (dash <= 0 || dash > 80 || track.Title.Length <= dash + 3) return null;
        var head = track.Title[..dash].Trim();
        if (!head.Any(char.IsLetter)) return null;
        return Credits(head).Intersect(Credits(track.Channel)).Any() ? null : head;
    }

    /// <summary>
    /// Channels that publish other artists' songs: a label word in the name (UKF Drum &amp; Bass, Nightblue Music, RAM Records).
    /// Counting "X - Song" titles is not enough: bands use the dash for track numbers ("10 - The Race") and song parts.
    /// </summary>
    public static HashSet<string> LabelChannels(IEnumerable<MusicTrack> library)
    {
        var labels = new HashSet<string>(StringComparer.Ordinal);
        foreach (var channel in library.GroupBy(t => LibrarySearch.Normalize(t.Channel)))
        {
            if (channel.Key.Length == 0) continue;
            if (LabelWords.IsMatch(channel.Key)) labels.Add(channel.Key);
        }
        return labels;
    }

    /// <summary>The song's artist: the artist in the title for a label channel ("Spor - Count My Blessings"), else the channel.</summary>
    public static string CreditOf(MusicTrack track, HashSet<string> labels) =>
        labels.Contains(LibrarySearch.Normalize(track.Channel)) && TitleHead(track) is { } head ? head : track.Channel;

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

    internal static readonly string[] CreditSeparators = [", ", " & ", " feat. ", " Feat. ", " ft. ", " Ft. ", " x ", " X ", "; ", " / "];

    /// <summary>The names in one artist credit: "Mehringer, sosehol" is Mehringer and sosehol.</summary>
    public static IEnumerable<string> Credits(string channel) =>
        channel.Split(CreditSeparators, StringSplitOptions.RemoveEmptyEntries | StringSplitOptions.TrimEntries)
            .Select(LibrarySearch.Normalize).Where(name => name.Length > 0).DefaultIfEmpty(LibrarySearch.Normalize(channel));

    /// <summary>
    /// Songs of one album name whose credits share an artist are one album: "Mehringer" and "Mehringer, sosehol" belong
    /// together (12 Dec 2026, owner: the same album showed several times). Credits that share nobody stay apart.
    /// </summary>
    private static List<List<MusicTrack>> ArtistGroups(List<MusicTrack> songs, Func<MusicTrack, string> credit)
    {
        var parent = Enumerable.Range(0, songs.Count).ToArray();
        int Find(int i) { while (parent[i] != i) i = parent[i] = parent[parent[i]]; return i; }
        var owner = new Dictionary<string, int>();
        for (var i = 0; i < songs.Count; i++)
            foreach (var name in Credits(credit(songs[i])))
                if (owner.TryGetValue(name, out var other)) parent[Find(i)] = Find(other);
                else owner[name] = i;
        return songs.Select((song, i) => (song, root: Find(i))).GroupBy(x => x.root).Select(g => g.Select(x => x.song).ToList()).ToList();
    }

    /// <summary>The shortest credit, so the main artist shows rather than a list with guests; the commonest breaks a tie.</summary>
    private static string MainArtist(List<MusicTrack> songs, Func<MusicTrack, string> credit) =>
        songs.Select(t => credit(t).Trim()).Where(c => c.Length > 0).GroupBy(c => c)
            .OrderBy(g => g.Key.Length).ThenByDescending(g => g.Count()).ThenBy(g => g.Key, StringComparer.Ordinal)
            .Select(g => g.Key).FirstOrDefault() ?? "";

    private static string MostCommon(IEnumerable<string> values) =>
        values.Where(v => v.Length > 0).GroupBy(v => v).OrderByDescending(g => g.Count()).ThenBy(g => g.Key, StringComparer.Ordinal)
            .Select(g => g.Key).FirstOrDefault() ?? "";
}
