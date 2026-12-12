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
        // 12 Dec 2026, owner: spellings of one album showed three times; singles were listed as albums; label channels hid the artist.
        var spelled = LibraryAlbums.Build([
            Song("A Csillagok Háborognak", "Irigy Hónaljmirigy"), Song("A Csillagok Háborognak", "Irigy Hónaljmirigy"),
            Song("A Csillagok H Borognak", "Irigy Hónaljmirigy"), Song("A Csillagok Haborognak - Archívum", "Irigy Hónaljmirigy"),
            Song("Hits Part 1", "Band"), Song("Hits Part 1", "Band"), Song("Hits Part 2", "Band"), Song("Hits Part 2", "Band"),
            Song("Afraid of the Dark (feat. Sophiya) [Hayve Remix] - Single", "Nightblue Music", "KUURO - Afraid of the Dark"),
            Song("Future Retro", "Wayne Lytle", "Future Retro"), Song("Blessings", "UKF Drum & Bass", "Spor - Blessings"),
            Song("Anachronic", "UKF Drum & Bass", "Spor - Count My Blessings"), Song("Spectrum EP", "Muzzy", "Muzzy - Spectrum"),
            Song("A Csillagok Haborognak - Archívum", "Irigy Hónaljmirigy", "Utolsó szám - Zűr az űrben II."),
            Song("Total Terror Part I", "Front Line Assembly"), Song("Total Terror Part II", "Front Line Assembly"),
            Song("Invaders Must Die [Bonus Tracks]", "The Prodigy"), Song("Invaders Must Die", "The Prodigy")]);
        Check(spelled.Count(a => a.Artist == "Irigy Hónaljmirigy") == 1
            && spelled.Single(a => a.Artist == "Irigy Hónaljmirigy") is { Name: "A Csillagok Háborognak", Tracks.Count: 5 }
            && spelled.Count(a => a.Name.StartsWith("Total Terror", StringComparison.Ordinal)) == 2
            && spelled.Single(a => a.Artist == "The Prodigy").Name == "Invaders Must Die",
            "Spellings of one album were not merged: " + string.Join(", ", spelled.Select(Label)));
        Check(spelled.Count(a => a.Artist == "Band") == 2, "Part 1 and Part 2 merged");
        Check(spelled.All(a => !a.Name.EndsWith("Single", StringComparison.Ordinal) && a.Name != "Future Retro" && a.Name != "Blessings"),
            "A single was listed as an album: " + string.Join(", ", spelled.Select(Label)));
        Check(spelled.Single(a => a.Name == "Anachronic").Artist == "Spor" && spelled.Single(a => a.Name == "Spectrum EP").Artist == "Muzzy",
            "The artist in the title was not used for a label channel");
        // The server's catalogue (12 Dec 2026): covers and song counts, singles and unknown one-song albums hidden.
        Check(LibraryAlbumCatalogue.Loose("Kamakawiwoʻole Ő!") == "kamakawiwooleo" && LibraryAlbumCatalogue.Loose("Звезда") == "звезда",
            "Album keys differ from the server's: " + LibraryAlbumCatalogue.Loose("Kamakawiwoʻole Ő!"));
        var listed = LibraryAlbums.Build([Song("Meteora", "Linkin Park", "Numb"), Song("Lonely", "Nobody"), Song("Pair", "Duo"), Song("Pair", "Duo"),
            Song("Unchecked", "Someone"), Song("Afraid", "Kuuro"), Song("Anachronic", "UKF Drum & Bass", "Spor - Count My Blessings"),
            Song("Marked", "Family Band")]);
        var catalogue = LibraryAlbumCatalogue.Parse(System.Text.Json.JsonDocument.Parse("""
            {"albums": {"meteora\nlinkinpark": ["album", 13, "/api/discovery/covers/aa.jpg"], "lonely\nnobody": ["", 0, ""],
             "pair\nduo": ["", 0, ""], "afraid\nkuuro": ["single", 1, ""], "anachronic\nspor": ["ep", 6, "https://elsewhere/x.jpg"],
             "marked\nfamilyband": ["", 0, ""]}, "complete": ["marked\nfamilyband"]}
            """).RootElement);
        var applied = LibraryAlbumCatalogue.Apply(listed, catalogue, LibraryAlbums.LabelChannels(listed.SelectMany(a => a.Tracks)));
        Check(string.Join(",", applied.Select(a => a.Name)) == "Anachronic,Marked,Meteora,Pair,Unchecked",
            "Catalogue filter: " + string.Join(",", applied.Select(a => a.Name)));
        Check(applied.Single(a => a.Name == "Meteora") is { Total: 13, Cover: "/api/discovery/covers/aa.jpg" }
            && applied.Single(a => a.Name == "Anachronic") is { Total: 6, Cover: "" } && applied.Single(a => a.Name == "Marked").Total == 1,
            "Catalogue counts or covers were wrong, or an outside cover address was kept");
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
