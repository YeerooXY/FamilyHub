using System.Net;
using System.Net.Http.Headers;
using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using FamilyHub.Client.Core;

internal static class CompactListChecks
{
    public static async Task<int> RunAsync()
    {
        const string id = "abcdefghijk";
        const string download = "/api/library/abcdefghijk/download";
        const string info = "/api/library/abcdefghijk/playback-info";
        var audio = Encoding.UTF8.GetBytes("verified fixture audio");
        var hash = Convert.ToHexString(SHA256.HashData(audio)).ToLowerInvariant();
        var common = new { id, title = "Fixture song", channel = "Artist", library_album = "Album", genre = "Rock",
            duration = 158.5, saved = true, added_at = "2026-11-30T12:00:00Z", download_size = audio.Length,
            playback_version = "opus96-v2", playback_gain_db = -4, listening_version = "trimmed", preparing = false,
            bpm = 120, key = "8A", key_name = "A minor" };
        var commonJson = JsonSerializer.Serialize(common);
        var fullRow = commonJson[..^1] + $$"""
            ,"url":"https://www.youtube.com/watch?v={{id}}","download_url":"{{download}}","playback_info_url":"{{info}}","download_sha256":"{{hash}}","download_extension":".opus","original_duration":180,"source_start":10,"source_end":168.5,"over_peak":true,"lufs":-12,"true_peak":2,"loudness_lufs":-12,"true_peak_db":2}
            """;
        var liteRow = commonJson[..^1] + ",\"loudness_lufs\":-12,\"true_peak_db\":2}";
        const string otherRows = """
            {"id":"local-0000000000000001","url":"","saved":true,"title":"Local audio","preparing":true},
            {"id":"0123456789A","url":"","saved":true,"title":"Explicitly empty"},
            {"id":"0123456789b","url":"https://youtu.be/0123456789b","saved":true,"title":"Alternate URL"}
            """;
        var fullLibrary = $$"""{"results":[{{fullRow}},{{otherRows}}]}""";
        var liteLibrary = $$"""{"lite":true,"results":[{{liteRow}},{{otherRows}}]}""";
        const string fullPlaylists = """
            {"playlists":[{"id":"fixture","revision":4,"tracks":[{"source_id":"abcdefghijk","title":"Fixture song","state":"saved"}]}]}
            """;
        const string litePlaylists = """
            {"lite":true,"playlists":[{"id":"fixture","revision":4,"tracks":[
              {"position":0,"source_id":"abcdefghijk","state":"saved","spotify_uri":"spotify:track:fixture","added_at":"2026-11-30T12:00:00Z","added_by":"alex","album":"Playlist album"},
              {"position":1,"source_id":"missing1234","state":"ready","title":"Unmatched song","artist":"Unmatched artist","album":"Unmatched album","duration":70},
              {"position":2,"source_id":"abcdefghijk","state":"saved"}]}]}
            """;
        var count = 0;
        void Check(bool condition, string message) { if (!condition) throw new InvalidOperationException(message); count++; }
        var compact = false;
        var unchanged = false;
        var missingHash = false;
        var metadataReads = 0;
        var audioReads = 0;
        var origin = new Uri("https://compact.test/");
        using var api = new FamilyHubApi(origin, new Handler(request => Task.FromResult(Respond(request))));
        HttpResponseMessage Respond(HttpRequestMessage request)
        {
            var uri = request.RequestUri!;
            if (uri.PathAndQuery == "/api/library?id=" + id)
            {
                Check(request.Headers.IfNoneMatch.Count == 0, "Targeted library read used the list tag");
                return Json("{\"results\":[" + fullRow + "]}");
            }
            if (uri.AbsolutePath == info)
            {
                Check(uri.Query == "?quality=max&lead=0" && audioReads == 0, "Original playback metadata must precede the transfer");
                metadataReads++;
                return Json(missingHash ? fullRow.Replace(hash, "", StringComparison.Ordinal) : fullRow);
            }
            if (uri.AbsolutePath == download)
            {
                audioReads++;
                Check(metadataReads == 2 && request.Headers.IfRange?.EntityTag?.Tag == '"' + hash + '"'
                    && request.Headers.Range?.Ranges.Single().From == 5, "Resume missed the playback-info hash or partial file");
                var response = new HttpResponseMessage(HttpStatusCode.PartialContent) { Content = new ByteArrayContent(audio[5..]) };
                response.Content.Headers.ContentRange = new ContentRangeHeaderValue(5, audio.Length - 1, audio.Length);
                return response;
            }
            var library = uri.AbsolutePath == "/api/library";
            Check((library || uri.AbsolutePath == "/api/playlists") && uri.Query == "?lite=1", "Only full-list reads should request lite");
            var tag = new EntityTagHeaderValue($"\"{(library ? "library" : "playlists")}-{(compact ? "lite" : "full")}\"");
            if (unchanged)
            {
                Check(request.Headers.IfNoneMatch.Single().Equals(tag), "A conditional request used the wrong list or form ETag");
                return new(HttpStatusCode.NotModified);
            }
            Check(request.Headers.IfNoneMatch.Count == 0, "A legacy full ETag was sent on a lite request");
            var value = Json(library ? compact ? liteLibrary : fullLibrary : compact ? litePlaylists : fullPlaylists);
            value.Headers.ETag = tag;
            return value;
        }

        var full = (await api.GetLibraryIfChangedAsync())!;
        Check(full[0].DownloadSha256 == hash && full[1].DownloadUrl.Length == 0, "Older server full rows were rewritten");
        Check((await api.GetPlaylistsIfChangedAsync())!.Single().Tracks.Single().Title == "Fixture song", "Older playlist response was lost");
        compact = true;
        var lite = (await api.GetLibraryIfChangedAsync())!;
        Check(lite[0] == (full[0] with { DownloadSha256 = "", DownloadExtension = "", OriginalDuration = null,
            SourceStart = null, SourceEnd = null, OverPeak = false }), "Lite and full list fields differ");
        Check(lite[1] is { Url: "", Preparing: true } && lite[1].PlaybackInfoUrl.EndsWith("/playback-info")
            && lite[2].Url.Length == 0 && lite[3].Url == "https://youtu.be/0123456789b", "Lite materialization replaced a stored URL");
        var playlist = (await api.GetPlaylistsIfChangedAsync())!.Single();
        Check(playlist.Revision == 4 && playlist.Tracks.Select(row => row.Position).SequenceEqual([0, 1, 2])
            && playlist.Tracks[0] is { RecordingId: id, State: "saved", Album: "Playlist album", SpotifyUri: "spotify:track:fixture", AddedBy: "alex", AddedAt: not null }
            && playlist.Tracks[2].RecordingId == id, "Lite playlist lost order, duplicate tracks, or annotations");
        var fallback = PlaylistSongs.CatalogueTrack(playlist.Tracks[1]);
        Check(fallback is { Title: "Unmatched song", Channel: "Unmatched artist", LibraryAlbum: "Unmatched album", Duration: 70 }, "Unmatched playlist fallback was lost");
        unchanged = true;
        Check(await api.GetLibraryIfChangedAsync() is null && await api.GetPlaylistsIfChangedAsync() is null, "A 304 did not preserve the current lists");
        Check(await api.GetLibraryRecordingAsync(id) == full[0], "Targeted read changed the full recording");
        unchanged = false;
        Check((await api.GetLibraryAsync())[0] == lite[0] && (await api.GetPlaylistsAsync()).Single().Tracks.Count == 3,
            "Unconditional list reads did not use lite");

        var root = Path.Combine(Path.GetTempPath(), "familyhub-compact-" + Guid.NewGuid().ToString("N"));
        try
        {
            var offline = new OfflineLibrary(root, origin, "alex");
            await File.WriteAllTextAsync(Path.Combine(offline.RootDirectory, "library.json"), "[" + fullRow + "]");
            Check((await offline.GetLibraryAsync()).Single() == full[0], "Old full disk snapshot no longer loads");
            await offline.SaveLibraryAsync(lite);
            var reopened = new OfflineLibrary(root, origin, "alex");
            var savedLite = (await reopened.GetLibraryAsync())[0];
            Check(savedLite == lite[0] && await reopened.GetVerifiedDownloadedPathAsync(savedLite) is null,
                "Offline snapshot lost lite fields or used an unknown hash");
            var key = Convert.ToHexString(SHA256.HashData(Encoding.UTF8.GetBytes(id))).ToLowerInvariant();
            var part = Path.Combine(offline.RootDirectory, $"{key}.{hash}.part");
            await File.WriteAllBytesAsync(part, audio[..5]);
            missingHash = true;
            try
            {
                await reopened.DownloadAsync(savedLite, api);
                throw new InvalidOperationException("Playback-info without a hash allowed a download");
            }
            catch (InvalidDataException)
            {
                Check(audioReads == 0 && File.ReadAllBytes(part).SequenceEqual(audio[..5]), "A missing hash started a transfer or discarded a partial file");
            }
            missingHash = false;
            var path = await reopened.DownloadAsync(savedLite, api);
            Check(audioReads == 1 && File.ReadAllBytes(path).SequenceEqual(audio) && path.EndsWith(".opus"), "Lite row did not resume and verify the original audio");
            Check(reopened.GetDownloadedTrack(id) is { OverPeak: true, OriginalDuration: 180, SourceStart: 10, SourceEnd: 168.5 },
                "Playback-info metadata was not kept with the verified download");
            Check(await reopened.GetVerifiedDownloadedPathAsync(savedLite) is null, "A lite row with an unknown hash verified a cached file");
        }
        finally { if (Directory.Exists(root)) Directory.Delete(root, recursive: true); }

        Console.WriteLine($"Compact library fixture: {Encoding.UTF8.GetByteCount(liteLibrary)} bytes lite, {Encoding.UTF8.GetByteCount(fullLibrary)} bytes full.");
        return count;
    }

    private static HttpResponseMessage Json(string content) => new(HttpStatusCode.OK)
    { Content = new StringContent(content, Encoding.UTF8, "application/json") };
}
