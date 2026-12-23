using System.Net;
using System.Net.Http.Json;
using System.Text.Json;
using FamilyHub.Client.Core;

/// <summary>Songs the server does not have yet, each stored only when the test says so, and playlists that keep their edits.</summary>
internal static class PlaylistAddsFixture
{
    public static readonly MusicTrack[] Songs = [
        new() { Id = "NewSong0001", Url = "https://www.youtube.com/watch?v=NewSong0001", Title = "Talk Dirty", Channel = "Jason Derulo", Duration = 178 },
        new() { Id = "NewSong0002", Url = "https://www.youtube.com/watch?v=NewSong0002", Title = "Wiggle", Channel = "Jason Derulo", Duration = 193 },
        new() { Id = "NewSong0003", Url = "https://www.youtube.com/watch?v=NewSong0003", Title = "Trumpets", Channel = "Jason Derulo", Duration = 217 }];
    public static List<MusicPlaylist> Playlists = [];
    public static readonly Dictionary<string, string> States = [];
    /// <summary>The next edits that answer as if another device had changed the playlist first.</summary>
    public static int Conflicts;

    public static void Map(WebApplication app)
    {
        app.MapPost("/fixture/playlist-adds/reset", () => { Playlists = []; States.Clear(); Conflicts = 0; });
        app.MapPost("/fixture/playlist-adds/conflict", () => { Conflicts = 1; });
        app.MapPost("/fixture/playlist-adds/{id}/{state}", (string id, string state) => { lock (States) States[id] = state; });
        app.MapGet("/fixture/playlist-adds", () => { lock (States) return Playlists.ToDictionary(p => p.Name, p => p.Tracks.Select(t => t.SourceId).ToArray()); });
    }

    /// <summary>Hands the session the kept playlists, or keeps the ones it starts with.</summary>
    public static List<MusicPlaylist> Keep(List<MusicPlaylist> initial) => Playlists.Count > 0 ? [.. Playlists] : [.. Playlists = [.. initial.Select(p => p with { Id = p.Id.PadRight(22, '0') })]];

    public static async Task<HttpResponseMessage?> Reply(HttpRequestMessage request, CancellationToken token)
    {
        var path = request.RequestUri!.AbsolutePath;
        object Job(string id) { lock (States) return new { job = new { id = "job-" + id, source_id = id, state = States.GetValueOrDefault(id, "running"), phase = "fetch",
            message = States.GetValueOrDefault(id) == "error" ? "This video is not available." : "Downloading", saved = States.GetValueOrDefault(id) == "done" } }; }
        if (path == "/api/jobs" && request.Method == HttpMethod.Post)
        {
            using var body = JsonDocument.Parse(await request.Content!.ReadAsStringAsync(token));
            return Json(Job(body.RootElement.GetProperty("url").GetString()![^11..]));
        }
        if (path.StartsWith("/api/jobs/job-", StringComparison.Ordinal)) return Json(Job(path["/api/jobs/job-".Length..]));
        if (path == "/api/library" && Songs.FirstOrDefault(song => request.RequestUri.Query == "?id=" + song.Id) is { } wanted)
        {
            lock (States) return Json(new { results = States.GetValueOrDefault(wanted.Id) == "done" ? new[] { wanted with { Saved = true, DownloadUrl = "/api/library/" + wanted.Id + "/download" } } : [] });
        }
        if (path == "/api/playlists" && request.Method == HttpMethod.Get) return Json(new { playlists = Playlists });
        if (path.StartsWith("/api/playlists/", StringComparison.Ordinal) && request.Method == HttpMethod.Patch)
        {
            using var body = JsonDocument.Parse(await request.Content!.ReadAsStringAsync(token));
            lock (States)
            {
                var index = Playlists.FindIndex(p => p.Id == path["/api/playlists/".Length..]);
                var playlist = Playlists[index];
                if (Conflicts > 0) { Conflicts--; Playlists[index] = playlist with { Revision = playlist.Revision + 1 }; }
                if (body.RootElement.GetProperty("revision").GetInt32() != Playlists[index].Revision)
                    return Json(new { error = "This playlist changed on another device." }, HttpStatusCode.Conflict);
                List<PlaylistTrack> tracks = [.. playlist.Tracks];
                if (body.RootElement.TryGetProperty("remove_index", out var position)) tracks.RemoveAt(position.GetInt32());
                else
                {
                    var song = Songs.First(row => row.Id == body.RootElement.GetProperty("add_source_id").GetString());
                    tracks.Add(new() { Title = song.Title, Artist = song.Channel, SourceId = song.Id, State = "saved", Duration = song.Duration });
                }
                Playlists[index] = Playlists[index] with { Revision = playlist.Revision + 1, Tracks = tracks };
                return Json(new { playlist = Playlists[index] });
            }
        }
        return null;
    }

    private static HttpResponseMessage Json(object value, HttpStatusCode status = HttpStatusCode.OK) =>
        new(status) { Content = JsonContent.Create(value, options: FamilyHubApi.JsonOptions) };
}
