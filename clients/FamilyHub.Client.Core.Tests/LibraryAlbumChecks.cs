using FamilyHub.Client.Core;

// Albums in Playlists (owner, 12 Dec 2026): every album with a library song, A to Z first, then other scripts.
static class LibraryAlbumChecks
{
    public static int Run()
    {
        var checks = 0;
        void Check(bool condition, string message) { if (!condition) throw new Exception(message); checks++; }
        var number = 0;
        MusicTrack Song(string album, string artist, string title = "") =>
            new() { Id = "t" + number++, Title = title.Length > 0 ? title : "Song " + number, LibraryAlbum = album, Channel = artist };
        var library = new List<MusicTrack>
        {
            Song("Meteora", "Linkin Park"), Song("Meteora", "Linkin Park"), Song("meteora", "Linkin Park"),
            Song("Ábránd", "Kati"), Song("Zebra", "Z"), Song("Apple", "A"),
            Song("Звезда по имени Солнце", "Kino"), Song("1999", "Prince"), Song("¡Uno!", "Green Day"),
            Song("Greatest Hits", "Queen"), Song("Greatest Hits", "Queen"), Song("Greatest Hits", "ABBA"),
            Song("Summer Party", "A1"), Song("Summer Party", "B2"), Song("Summer Party", "C3"),
            Song("A bálban", "Mehringer"), Song("A bálban", "Mehringer, sosehol"), Song("A bálban", "Mehringer, Atka, bennz, Ocean"),
            Song("A bálban", "Mehringer, sosehol, Váradi Roma Café"), Song("ad astra", "imago mundi"), Song("ad astra", "imago mundi, Mehringer"),
            Song("Selected recordings", "Someone"), Song("Unknown album", "Someone"), Song("mp3", "Someone"), Song("", "Nobody"),
        };
        library.Add(library[0]);
        var albums = LibraryAlbums.Build(library);
        string Label(LibraryAlbum a) => a.Name + "/" + a.Artist;
        var labels = albums.Select(Label).ToList();
        Check(labels.SequenceEqual([
            "A bálban/Mehringer", "Ábránd/Kati", "ad astra/imago mundi", "Apple/A", "Greatest Hits/ABBA", "Greatest Hits/Queen", "Meteora/Linkin Park",
            "Summer Party/Various artists", "¡Uno!/Green Day", "Zebra/Z", "1999/Prince", "Звезда по имени Солнце/Kino"]),
            "Album order: " + string.Join(", ", labels));
        Check(albums.Single(a => a.Name == "A bálban").Tracks.Count == 4, "Featured artists split an album");
        Check(LibraryAlbums.Credits("Earth, Wind & Fire").Count() == 3 && LibraryAlbums.Build([Song("Gratitude", "Earth, Wind & Fire", "September"),
            Song("Gratitude", "Earth, Wind & Fire", "Boogie")]).Single().Artist == "Earth, Wind & Fire", "A band name with a comma was cut");
        var meteora = albums.Single(a => a.Name == "Meteora");
        Check(meteora.Tracks.Count == 3, "A duplicated song or a lower-case album name split the album");
        Check(albums.Single(a => a.Artist == LibraryAlbums.VariousArtists).Tracks.Count == 3, "A compilation lost songs");
        Check(albums.Count(a => a.Name == "Greatest Hits") == 2, "Greatest Hits by two artists merged");
        Check(albums.All(a => a.Name is not ("Selected recordings" or "Unknown album" or "mp3" or "")), "A placeholder album was listed");
        Check(LibraryAlbums.LetterOf("Ábránd") == 'A' && LibraryAlbums.LetterOf("¡Uno!") == 'U' && LibraryAlbums.LetterOf("1999") == '#'
            && LibraryAlbums.LetterOf("Звезда") == '#', "Letters for the jump strip are wrong");
        Check(LibraryAlbums.Search(albums, "abrand").Single().Name == "Ábránd", "Album search must ignore accents");
        Check(LibraryAlbums.Search(albums, "linkin met").Single().Name == "Meteora", "Album search must match the artist too");
        Check(LibraryAlbums.Search(albums, "звезда").Single().Artist == "Kino", "Cyrillic search found nothing");

        var big = Enumerable.Range(0, 13000).Select(i => Song("Album " + (i / 4), "Artist " + (i % 900))).ToList();
        var watch = System.Diagnostics.Stopwatch.StartNew();
        var many = LibraryAlbums.Build(big);
        watch.Stop();
        Check(many.Count > 3000 && watch.ElapsedMilliseconds < 1000, $"13,000 songs took {watch.ElapsedMilliseconds} ms");
        return checks;
    }
}
