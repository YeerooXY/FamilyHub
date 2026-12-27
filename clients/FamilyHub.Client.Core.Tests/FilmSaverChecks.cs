using System.Net;
using System.Text;
using System.Text.Json;
using FamilyHub.Client.Core;

static class FilmSaverChecks
{
    const string Item = "5581b025e21b8bcd45eb8532408416d7";
    static readonly Uri Origin = new("https://films.test/");

    sealed class Server
    {
        public readonly List<string> Pieces = [];
        public readonly List<JsonElement> Library = [];
        public string Check = "ready", CheckError = "";
        public int Length = 6, Turns, BreakAt = -1;
        public bool InLibrary = true;
        public Func<int, Task>? OnPiece;

        public async Task<HttpResponseMessage> Answer(HttpRequestMessage request)
        {
            var path = request.RequestUri!.AbsolutePath;
            static HttpResponseMessage Json(object value) => new(HttpStatusCode.OK) { Content = new StringContent(JsonSerializer.Serialize(value), Encoding.UTF8, "application/json") };
            static HttpResponseMessage Plain(string text) => new(HttpStatusCode.OK) { Content = new StringContent(text) };
            if (path == "/api/movies/session") return Json(new { media_ticket = "ticket" });
            if (path is "/api/movies/saves/done" or "/api/movies/media/close") return Json(new { });
            if (path == "/api/movies/saves/check") return Json(new { state = Turns-- > 0 ? "waiting" : Check, error = CheckError });
            if (path == "/api/movies/library")
            {
                var body = JsonDocument.Parse(await request.Content!.ReadAsStringAsync()).RootElement.Clone();
                Library.Add(body);
                var asked = body.GetProperty("path").GetString()!;
                if (asked == "Items") return Json(new { result = new { Items = InLibrary
                    ? new object[] { new { Id = Item, Type = "Movie", Name = "Other name", ProviderIds = new { Tmdb = "101" } } } : [] } });
                if (asked.EndsWith("/PlaybackInfo")) return Json(new { result = new { MediaSources = new[] { new { Id = Item, Bitrate = 42_000_000, DefaultAudioStreamIndex = 1,
                    TranscodingUrl = $"/videos/{Item}/master.m3u8?VideoCodec=h264", MediaStreams = new object[] {
                        new { Type = "Video", Codec = "hevc", Height = 2160, Width = 3840 },
                        new { Type = "Audio", Index = 1, Language = "eng" }, new { Type = "Audio", Index = 2, Language = "hun" },
                        new { Type = "Subtitle", Index = 3, Language = "hun", IsTextSubtitleStream = true, DisplayTitle = "Magyar" },
                        new { Type = "Subtitle", Index = 4, Language = "ger", IsTextSubtitleStream = true } } } } } });
                return Json(new { result = (object?)null });
            }
            if (!request.RequestUri.Query.Contains("fhSave=1")) throw new Exception("A film request was not marked as a save");
            var folder = $"/api/movies/media/ticket/videos/{Item}/";
            if (path == folder + "master.m3u8") return Plain($"#EXTM3U\n#EXT-X-STREAM-INF:BANDWIDTH=1\n{folder}main.m3u8?a=1\n");
            if (path == folder + "main.m3u8") return Plain("#EXTM3U\n" + string.Concat(Enumerable.Range(0, Length)
                .Select(i => $"#EXTINF:3.000000, nodesc\n{folder}hls1/main/{i}.ts?a=1\n")) + "#EXT-X-ENDLIST\n");
            if (path.EndsWith("/Subtitles/3/Stream.vtt")) return Plain("WEBVTT\n");
            var index = int.Parse(Path.GetFileNameWithoutExtension(path));
            if (OnPiece is not null) await OnPiece(index);
            if (index == BreakAt) { BreakAt = -1; throw new HttpRequestException("lost"); }
            lock (Pieces) Pieces.Add(Path.GetFileName(path));
            return Plain("piece" + index);
        }
    }

    static async Task<bool> Until(Func<bool> done)
    {
        for (var i = 0; i < 500 && !done(); i++) await Task.Delay(10);
        return done();
    }

    public static async Task RunAsync(Action<bool, string> check)
    {
        var root = Path.Combine(Path.GetTempPath(), "fh-films-" + Guid.NewGuid().ToString("N"));
        try
        {
            var number = 0;
            (Server Server, FilmSaver Saver, SavedFilmStore Store, FakeDevice Device) Make(Server? server = null, string? folder = null)
            {
                server ??= new();
                var device = new FakeDevice();
                var store = new SavedFilmStore(folder ?? Path.Combine(root, (++number).ToString()));
                var api = new FamilyHubApi(Origin, new Handler(server.Answer));
                return (server, new(store, new() { Api = () => device.Online ? api : null, Connection = () => device.Connection, MobileData = () => device.Mobile,
                    FreeBytes = _ => device.Free, Poll = TimeSpan.FromMilliseconds(20), Turn = TimeSpan.FromMilliseconds(20), ServerPoll = TimeSpan.FromMilliseconds(20) }), store, device);
            }
            static SavedFilm Film(string item = Item) => new() { ItemId = item, Title = "First Orbit", Tmdb = "101", Year = 2026, AudioLanguage = "hu" };

            var (server, saver, store, device) = Make();
            saver.Start();
            server.Turns = 1;
            server.BreakAt = 3;
            var film = saver.Add(Film());
            check(await Until(() => film.Ready), "A film is saved to the end");
            check(server.Pieces.Count == 6 && server.Pieces.Distinct().Count() == 6, "A lost connection repeats no piece that had arrived");
            check(film.Bytes == 36 && film.SavedSeconds == 18 && film.Seconds == 18, "Size and length are counted from the pieces");
            var asked = server.Library.Last(call => call.GetProperty("path").GetString()!.EndsWith("PlaybackInfo")).GetProperty("payload");
            check(asked.GetProperty("AudioStreamIndex").GetInt32() == 2 && asked.GetProperty("MaxStreamingBitrate").GetInt64() == FilmSaver.FullHd,
                "A 4K film is saved in 1080p with the preferred sound");
            check(film.Sound == "hu", "The player knows which sound was saved");
            check(film.Subtitles is [{ Language: "hu", File: "subtitle-3.vtt" }], "Only Hungarian and English subtitles are saved");
            using (var playlist = new StreamReader(saver.Open(film.Key, "index.m3u8")!.Value.Content))
                check((await playlist.ReadToEndAsync()).Contains("00005.ts\n#EXT-X-ENDLIST"), "The saved film has a playlist of its own files");
            foreach (var bad in new[] { "../film.json", "film.json", "00001.ts.part", "..\\x.ts" })
                check(saver.Open(film.Key, bad) is null, "The player reaches only a film's own files: " + bad);
            check(saver.Open("../../x", "00000.ts") is null, "The player cannot leave the films folder");
            check(ReferenceEquals(saver.Add(Film()), film) && saver.Films.Count == 1, "A film is saved once");

            check(!await saver.WatchedAsync(film.Key, 8, true) && !film.PositionPending && saver.Films.Count == 1, "A half-watched film stays");
            var stopped = server.Library.Last();
            check(stopped.GetProperty("path").GetString() == "Sessions/Playing/Stopped" && stopped.GetProperty("payload").GetProperty("PositionTicks").GetInt64() == 80_000_000,
                "The server hears where the film was left");
            device.Online = false;
            check(!await saver.WatchedAsync(film.Key, 17.8, true) && film.PositionPending && saver.Films.Count == 1,
                "Without a connection a watched film stays until the server knows");
            device.Online = true;
            saver.ConnectionChanged();
            check(await Until(() => saver.Films.Count == 0) && !Directory.Exists(store.Folder(film)), "Then the watched film is deleted");

            (server, saver, store, device) = Make();
            device.Connection = "cellular";
            saver.Start();
            film = saver.Add(Film());
            check(await Until(() => film.State == "wifi") && server.Pieces.Count == 0, "Mobile data is not used without permission");
            device.Mobile = true;
            saver.ConnectionChanged();
            check(await Until(() => film.Ready), "The setting allows mobile data");
            film.DeleteAfterWatching = false;
            check(!await saver.WatchedAsync(film.Key, 18, true) && saver.Films.Count == 1, "A film marked to keep stays after watching");

            var reached = new TaskCompletionSource();
            var hold = new TaskCompletionSource();
            server = new() { OnPiece = async index => { if (index == 2) { reached.TrySetResult(); await hold.Task; } } };
            (server, saver, store, device) = Make(server);
            saver.Start();
            film = saver.Add(Film());
            await reached.Task;
            device.Connection = "cellular";
            saver.ConnectionChanged();
            hold.SetResult();
            check(await Until(() => film.State == "wifi") && server.Pieces.Count < 6, "Leaving Wi-Fi stops a running save");
            saver.Pause(film.Key);
            device.Connection = "wifi";
            saver.ConnectionChanged();
            await Task.Delay(80);
            check(film.State == "paused", "A paused film stays paused");
            saver.Dispose();
            var (_, again, _, _) = Make(server, Path.GetDirectoryName(store.Root));
            again.Start();
            film = again.Films.Single();
            check(film.State == "paused" && film.SavedSeconds >= 6, "A closed app keeps the pieces it had");
            again.Resume(film.Key);
            check(await Until(() => film.Ready) && server.Pieces.Distinct().Count() == 6, "It goes on after a restart");
            again.Delete(film.Key);
            check(!Directory.EnumerateDirectories(store.Root).Any(), "Delete removes the whole film");

            (server, saver, store, device) = Make(new() { Check = "refused", CheckError = "virus" });
            saver.Start();
            film = saver.Add(Film());
            check(await Until(() => film is { State: "failed", Error: "virus" }) && server.Pieces.Count == 0, "A refused film sends nothing to the device");
            (server, saver, store, device) = Make();
            device.Free = 1000;
            saver.Start();
            film = saver.Add(Film());
            check(await Until(() => film.State == "failed") && film.Error.Contains("free space") && server.Pieces.Count == 0, "A full device is told before anything is copied");

            (server, saver, store, device) = Make(new() { InLibrary = false });
            saver.Start();
            film = saver.Add(Film(""));
            await Task.Delay(100);
            check(film.State == "server" && server.Pieces.Count == 0, "A film the server still downloads waits");
            server.InLibrary = true;
            check(await Until(() => film.Ready) && film.ItemId == Item, "It is saved once it is in the library");
            check(ReferenceEquals(saver.Add(Film()), film), "The library's film is the one chosen during the download");
            saver.Dispose();
        }
        finally { if (Directory.Exists(root)) Directory.Delete(root, true); }
    }

    sealed class FakeDevice
    {
        public bool Online = true, Mobile;
        public string Connection = "wifi";
        public long Free = long.MaxValue / 2;
    }
}
