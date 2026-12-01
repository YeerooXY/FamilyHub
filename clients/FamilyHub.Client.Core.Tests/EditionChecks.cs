using System.Net;
using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using FamilyHub.App.Services;
using FamilyHub.Client.Core;

internal static class EditionChecks
{
    public static async Task<int> RunAsync()
    {
        var count = 0;
        void Check(bool value, string message) { if (!value) throw new Exception(message); count++; }
        var original = Encoding.UTF8.GetBytes("original with quiet beginning and ending");
        var trimmed = Encoding.UTF8.GetBytes("retained music packets");
        var track = new MusicTrack { Id = "abcdefghijk", Saved = true, Title = "Edition check",
            DownloadUrl = "/api/library/abcdefghijk/download", DownloadExtension = ".opus",
            PlaybackInfoUrl = "/api/library/abcdefghijk/playback-info",
            DownloadSha256 = Convert.ToHexString(SHA256.HashData(original)).ToLowerInvariant(), DownloadSize = original.Length };
        var current = track;
        var requests = 0;
        var playbackInfoRequests = 0;
        FamilyHubApi Api(Uri origin) => new(origin, new EditionHandler(request =>
        {
            object data = request.RequestUri!.AbsolutePath switch
            {
                "/api/connect" => new { family_profiles = true, csrf_token = "boot", profiles = new[] { new { id = "alex", name = "Alex" } } },
                "/api/profile/select" => new { profile = new { id = "alex", name = "Alex" }, csrf_token = "selected", preferences = new { volume = 1, shuffle = false } },
                "/api/listening/summary" => new { },
                "/api/library" when current == track => new { results = new[] { current } },
                "/api/library" => new { lite = true, results = new[] { new { id = current.Id, title = current.Title,
                    saved = current.Saved, download_size = current.DownloadSize, listening_version = current.ListeningVersion } } },
                "/api/playlists" => new { playlists = Array.Empty<object>() },
                "/api/library/abcdefghijk/download" => new { },
                "/api/library/abcdefghijk/playback-info" => current,
                _ => throw new Exception("Unexpected edition endpoint")
            };
            if (request.RequestUri.AbsolutePath == track.DownloadUrl)
            {
                requests++;
                return new(HttpStatusCode.OK) { Content = new ByteArrayContent(current == track ? original : trimmed) };
            }
            if (request.RequestUri.AbsolutePath == track.PlaybackInfoUrl)
            {
                Check(request.RequestUri.Query == "?quality=max&lead=0", "Cache lookup used the wrong edition");
                playbackInfoRequests++;
            }
            return new(HttpStatusCode.OK) { Content = new StringContent(JsonSerializer.Serialize(data, FamilyHubApi.JsonOptions), Encoding.UTF8, "application/json") };
        }));
        var session = new MusicSession(Api);
        try
        {
            await session.ConnectServerAsync("https://editions.test");
            await session.SelectProfileAsync("alex");
            session.SetStreamingQualityWifi("max");
            var oldDownload = await session.Offline!.DownloadAsync(track, session.Api!);
            Check(session.LocalPath(track) == oldDownload, "Original offline fixture missing");
            current = track with { ListeningVersion = "trimmed", DownloadSha256 = Convert.ToHexString(SHA256.HashData(trimmed)).ToLowerInvariant(), DownloadSize = trimmed.Length };
            await session.RefreshAsync();
            Check(session.CurrentRecording(track) is { ListeningVersion: "trimmed", NeedsDownloadMetadata: true }, "Stale queue did not resolve the current lite edition");
            Check(await session.GetKeptPlaybackPathAsync(track, CancellationToken.None) is null && playbackInfoRequests == 1,
                "A kept file was checked against an unknown hash or used after its source edition changed");
            var path = await session.CachePlaybackAsync(track, CancellationToken.None);
            Check(File.ReadAllBytes(path).SequenceEqual(trimmed), "Current edition was not downloaded");
            Check(requests == 2, "Edition update unexpectedly downloaded extra copies");
            Check(File.ReadAllBytes(oldDownload).SequenceEqual(original), "Edition update destroyed the existing offline original");
            Check(await session.CachePlaybackAsync(track, CancellationToken.None) == path && requests == 2, "Current edition cache was not reused");
            Check(playbackInfoRequests == 5, "Cached audio was checked without playback-info");
        }
        finally { session.Api?.Dispose(); }
        return count;
    }

    private sealed class EditionHandler(Func<HttpRequestMessage, HttpResponseMessage> respond) : HttpMessageHandler
    {
        protected override Task<HttpResponseMessage> SendAsync(HttpRequestMessage request, CancellationToken cancellationToken) => Task.FromResult(respond(request));
    }
}
