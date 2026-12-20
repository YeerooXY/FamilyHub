using System.Text.Json;
using FamilyHub.Client.Core;

static class PlaylistSongChecks
{
    public static int Run()
    {
        var checks = 0;
        void Check(bool condition, string message) { if (!condition) throw new Exception(message); checks++; }
        var playlistSongs = Enumerable.Range(0, 8).Select(i => new MusicTrack { Id = i.ToString() }).ToList();
        var noManual = new HashSet<MusicTrack>(ReferenceEqualityComparer.Instance);
        var shuffledPass = QueueSongs.ShuffledPass(playlistSongs, 0, noManual, new Random(42));
        Check(shuffledPass[0] == playlistSongs[0] && !shuffledPass.SequenceEqual(playlistSongs)
            && shuffledPass.Count == 8 && shuffledPass.ToHashSet().SetEquals(playlistSongs), "Shuffle pass changes order and includes every song once");
        var lastSongPass = QueueSongs.ShuffledPass(playlistSongs, 7, noManual, new Random(42));
        Check(lastSongPass[0] == playlistSongs[7] && lastSongPass.Count == 8 && lastSongPass.ToHashSet().SetEquals(playlistSongs),
            "Turning on shuffle at the last song starts another pass");
        var fadingPass = QueueSongs.ShuffledPass(playlistSongs, 3, noManual, new Random(42), crossfading: true);
        Check(fadingPass.Take(2).SequenceEqual(playlistSongs.Skip(3).Take(2)) && fadingPass.Count == 8 && fadingPass.ToHashSet().SetEquals(playlistSongs)
            && !fadingPass.Skip(2).SequenceEqual(playlistSongs.Skip(5).Concat(playlistSongs.Take(3))),
            "Shuffle during a crossfade preserves incoming song and randomizes the rest");
        var oldTrack = JsonSerializer.Deserialize<MusicTrack>("{\"id\":\"old\"}")!;
        Check(oldTrack.Bpm is null && oldTrack.Key is null && oldTrack.KeyName is null, "Old track JSON acquired invented analysis");
        var current = JsonSerializer.Deserialize<MusicTrack>("{\"id\":\"current\",\"bpm\":100,\"key\":\"12A\",\"key_name\":\"C# minor\"}")!;
        Check(current.Bpm == 100 && current.Key == "12A" && current.KeyName == "C# minor", "Analysis JSON did not deserialize");
        var original = current with { Title = "This Is My Life (Original Mix)" };
        Check(original.DisplayTitle == "This Is My Life" && original.Title.EndsWith("(Original Mix)"),
            "Compact titles must preserve the recording edition for details and matching");
        // A replacement choice saved with a null channel crashed the replace page on Windows (12 Dec 2026).
        var nameless = JsonSerializer.Deserialize<MusicTrack>("{\"id\":\"kino\",\"title\":\"Kino - The Last Hero / Кино - Последний Герой\",\"channel\":null}")!;
        Check(nameless.Channel == "" && nameless.DisplayTitle == "Kino - The Last Hero / Кино - Последний Герой", "A choice without a channel lost its title");
        var untitled = JsonSerializer.Deserialize<MusicTrack>("{\"id\":\"none\",\"title\":null,\"channel\":null}")!;
        Check(untitled.Title == "" && untitled.DisplayTitle == "" && SongTitles.Display(null, null) == "", "A choice without a title crashed");
        foreach (var title in new[] { "This Is My Life (Extended Mix)", "This Is My Life (Live)", "Original Mix" })
            Check(MusicTrack.CompactTitle(title) == title, "A distinctive recording title was hidden");

        var library = new Dictionary<string, MusicTrack>
        {
            ["a"] = new() { Id = "a", Title = "Zulu", Channel = "Alpha", LibraryAlbum = "Third", Duration = 90, Bpm = 110, Key = "10A" },
            ["b"] = new() { Id = "b", Title = "Bravo", Channel = "Zulu", LibraryAlbum = "First", Duration = 60, Bpm = 100, Key = "1A" },
            ["c"] = new() { Id = "c", Title = "Alpha", Channel = "Bravo", LibraryAlbum = "Second", Duration = 180, Bpm = 50, Key = "12B" }
        };
        var playlist = new MusicPlaylist { Tracks = [
            new() { SourceId = "a", AddedAt = "2026-11-01T00:00:00Z" },
            new() { SourceId = "b", AddedAt = "2026-11-03T00:00:00Z" },
            new() { SourceId = "c", AddedAt = "2026-11-02T00:00:00Z" },
            new() { Title = "Missing", Artist = "Unmatched artist", Album = "Unknown album" },
            new() { SourceId = "b", AddedAt = "2026-11-03T00:00:00Z" }
        ] };
        MusicTrack? Resolve(PlaylistTrack entry) => entry.SourceId is { } id ? library.GetValueOrDefault(id) : null;
        List<int> Positions(string sort = "Custom order", string search = "") =>
            PlaylistSongs.Positions(playlist, Resolve, search, sort);
        Check(Positions().SequenceEqual(new[] { 0, 1, 2, 3, 4 }), "Custom order lost source indexes");
        foreach (var (sort, expected) in new (string, int[])[] {
            ("Title", [2, 1, 4, 3, 0]), ("Artist", [0, 2, 3, 1, 4]), ("Album", [3, 1, 4, 2, 0]),
            ("Date added", [1, 4, 2, 0, 3]), ("Duration", [3, 1, 4, 0, 2]),
            ("BPM", [2, 1, 4, 0, 3]), ("Key", [1, 4, 0, 2, 3]) })
            Check(Positions(sort).SequenceEqual(expected), "Incorrect playlist sort: " + sort);
        Check(Positions(search: " FIRST ").SequenceEqual(new[] { 1, 4 }), "Album search or duplicates lost");
        Check(PlaylistSongs.Positions(playlist, Resolve, "", "BPM", true).SequenceEqual(new[] { 0, 1, 4, 2, 3 }),
            "Descending tempo lost stable ties or put missing tempos first");
        Check(PlaylistSongs.Positions(playlist, Resolve, "", "Position", true).SequenceEqual(new[] { 4, 3, 2, 1, 0 }),
            "Descending playlist position did not reverse the original order");
        Check(Positions(search: "unmatched artist").SequenceEqual(new[] { 3 }), "Unmatched metadata not searchable");
        Check(Positions(search: "missing title").Count == 0, "Empty search results failed");

        // Editing a playlist: order, removals and additions stay in the draft until it is saved.
        PlaylistTrack Entry(string id) => new() { SourceId = id, Title = id, Artist = "x" };
        MusicTrack Song(string id) => new() { Id = id, Title = id, Channel = "x" };
        MusicPlaylist List(params string[] ids) => new() { Tracks = [.. ids.Select(Entry)] };
        var draft = new PlaylistDraft();
        draft.Load(List("a", "b", "c"));
        string Order() => string.Join(",", draft.Rows.Select(row => row.RecordingId));
        Check(!draft.Changed && draft.Contains("b") && !draft.Contains("d"), "A fresh draft differs from its playlist");
        Check(draft.Move("saved-2", 0) && Order() == "c,a,b" && draft.Changed, "Moving a song lost its order");
        Check(!draft.Move("saved-2", 0) && !draft.Move("missing", 1), "A move that changes nothing was reported");
        draft.Remove("saved-0"); draft.Add(Song("d")); draft.Add(Song("d")); draft.Add(Song("a"));
        Check(Order() == "c,b,d,a", "Removing, adding or restoring a song went wrong: " + Order());
        Check(JsonSerializer.Serialize(draft.ToTracks()) == "[2,1,{\"id\":\"d\",\"title\":\"d\",\"artist\":\"x\",\"duration\":0},0]", "The saved form is wrong: " + JsonSerializer.Serialize(draft.ToTracks()));
        draft.RemoveRecording("a");
        draft.Rebase(List("b", "a", "c", "e"));
        Check(Order() == "c,b,d,e", "Another device's changes were lost: " + Order());
        Check(JsonSerializer.Serialize(draft.ToTracks()).StartsWith("[2,0,{"), "Rebased songs kept stale positions");
        draft.Load(List("a", "a", "b")); draft.Remove("saved-0"); draft.Rebase(List("a", "a", "b", "c"));
        Check(Order() == "a,b,c", "A removed duplicate came back: " + Order());
        draft.Load(null);
        Check(!draft.Changed && draft.Rows.Count == 0, "A new playlist started with songs");

        // Shown titles, and the artists in a song's artist text.
        string Shown(string title, string artist = "") => SongTitles.Display(title, artist);
        Check(Shown("Numb (Official Music Video) [4K]") == "Numb" && Shown("Numb 1080p") == "Numb" && Shown("Numb (320 kbps)") == "Numb", "Upload descriptions stayed in a title");
        Check(Shown("Linkin Park - Numb (best audio quality available)", "Linkin Park") == "Numb", "The artist's name stayed in a title: " + Shown("Linkin Park - Numb (best audio quality available)", "Linkin Park"));
        Check(Shown("Skrillex - Skrillex - Bangarang", "Skrillex") == "Bangarang" && Shown("Bangarang - Original Mix") == "Bangarang", "A doubled artist name stayed");
        Check(Shown("Home (Live)", "X") == "Home (Live)" && Shown("Video Games") == "Video Games" && Shown("HD") == "HD" && Shown("Love - Hate", "X") == "Love - Hate" && Shown("(Official)") == "(Official)", "A real title lost words");
        Check(ArtistNames.First("Calvin Harris, Dua Lipa") == "Calvin Harris" && ArtistNames.First("Tyler, The Creator") == "Tyler, The Creator" && ArtistNames.First("Adele - Topic") == "Adele" && ArtistNames.First(" ") == "", "The main artist was misread");
        Check(ArtistNames.Songs([Song("1") with { Channel = "Dua Lipa" }, Song("2") with { Channel = "Calvin Harris, Dua Lipa" }, Song("3") with { Channel = "Dua" }], "dua lipa").Count == 2, "An artist's songs were missed");

        // Pasted links.
        Check(MusicLinks.Read("https://open.spotify.com/playlist/x") is ("spotify", { Count: 0 }), "Spotify link");
        Check(MusicLinks.Read("https://youtu.be/dQw4w9WgXcQ https://www.youtube.com/watch?v=abcdefghijk&t=3") is ("youtube", { Count: 2 }), "Video links");
        Check(MusicLinks.Read("https://www.youtube.com/watch?v=dQw4w9WgXcQ&list=PL1234567890") is ("youtube", { Count: 0 }), "A playlist link with a video");
        Check(MusicLinks.Read("https://example.com/x") is (null, { Count: 0 }) && MusicLinks.Read("hello").Site is null && MusicLinks.Read("").Site is null, "Unknown links");
        Check(MusicLinks.Site("https://open.spotify.com.example.com/x") is null && MusicLinks.Site("http://youtu.be/x") is null, "A lookalike site was accepted");
        return checks;
    }
}
