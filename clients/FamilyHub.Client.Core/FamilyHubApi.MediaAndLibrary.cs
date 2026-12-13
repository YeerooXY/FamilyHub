using System.Net;
using System.Net.Http.Json;
using System.Text.Json;
using System.Text.RegularExpressions;

namespace FamilyHub.Client.Core;

public sealed partial class FamilyHubApi
{
    public async Task<List<MusicTrack>> GetLibraryAsync(CancellationToken cancellationToken = default) =>
        (await RequestJsonAsync<LibraryResponse>(HttpMethod.Get, "/api/library?lite=1", null, cancellationToken)).Materialize();

    public async Task<MusicTrack> MatchRecommendationAsync(MusicTrack track, CancellationToken token, bool background = false)
    {
        if (!track.IsDeezerSuggestion) return track;
        var match = await RequestJsonAsync<MusicTrack>(HttpMethod.Post, "/api/recommendations/match",
            new { id = track.Id }, token, background);
        if (!Regex.IsMatch(match.Id, @"\A(?:[A-Za-z0-9_-]{11}|local-[0-9a-f]{16})\z") ||
            string.IsNullOrEmpty(match.Url) && (!match.Saved || string.IsNullOrEmpty(match.DownloadUrl)))
            throw new InvalidDataException("The server returned an invalid recording.");
        return match;
    }

    public async Task<RecordingJob> GetOrCreateRecordingJobAsync(MusicTrack track, CancellationToken token,
        bool background = false, bool prefetch = false, string? action = null, bool retry = false)
    {
        token.ThrowIfCancellationRequested();
        var key = (UserName, track.Id);
        Task<RecordingJob> request;
        bool reused;
        lock (recordingRequests)
        {
            if (recordingRequests.TryGetValue(key, out var existing) && !existing.Request.IsFaulted && !existing.Request.IsCanceled)
            {
                request = existing.Request;
                reused = request.IsCompletedSuccessfully;
            }
            else
            {
                if (retry) throw new FamilyHubApiException("The preparation job is unavailable.", 404);
                var now = DateTimeOffset.UtcNow;
                foreach (var expired in recordingRequests.Where(row => now - row.Value.Started > TimeSpan.FromHours(2)).Select(row => row.Key).ToArray())
                    recordingRequests.Remove(expired);
                request = StartRecordingJobAsync(track, background, prefetch, action);
                recordingRequests[key] = (now, request);
                reused = false;
            }
        }

        var job = await request.WaitAsync(token);
        if (!reused) return job;
        try
        {
            job = await GetRecordingJobAsync(job.Id, token);
            if (job.Active || job.State == "done" || retry || job.PlayableStream(track, OperatingSystem.IsWindows(), retry: false) is not null)
                return job;
        }
        catch (FamilyHubApiException error) when (error.StatusCode == 404 && !retry) { }

        token.ThrowIfCancellationRequested();
        lock (recordingRequests)
        {
            if (!recordingRequests.TryGetValue(key, out var latest) || latest.Request == request)
            {
                latest = (DateTimeOffset.UtcNow, StartRecordingJobAsync(track, background, prefetch, action));
                recordingRequests[key] = latest;
            }
            request = latest.Request;
        }
        return await request.WaitAsync(token);
    }

    private async Task<RecordingJob> StartRecordingJobAsync(MusicTrack track, bool background, bool prefetch, string? action)
    {
        // Individual playback attempts can stop waiting while the shared POST completes.
        using var timeout = new CancellationTokenSource(TimeSpan.FromSeconds(45));
        return (await RequestJsonAsync<RecordingJobResponse>(HttpMethod.Post, "/api/jobs",
            new { url = track.Url, title = track.Title, channel = track.Channel, allow_new = true, prefetch, play_action = action },
            timeout.Token, background)).Job;
    }

    public async Task<RecordingJob> GetRecordingJobAsync(string id, CancellationToken token)
    {
        if (!Regex.IsMatch(id, @"\A[A-Za-z0-9_-]{1,64}\z")) throw new InvalidDataException("Invalid preparation job.");
        return (await RequestJsonAsync<RecordingJobResponse>(HttpMethod.Get, "/api/jobs/" + id,
            cancellationToken: token, background: true)).Job;
    }

    public async Task WaitForRecordingStreamAsync(string path, CancellationToken cancellationToken, Action? waiting = null)
    {
        using var timeout = CancellationTokenSource.CreateLinkedTokenSource(cancellationToken);
        timeout.CancelAfter(TimeSpan.FromSeconds(8));
        var delay = TimeSpan.FromMilliseconds(250);
        try
        {
            while (true)
            {
                TimeSpan wait;
                using (var response = await SendAsync(HttpMethod.Head, path, null, timeout.Token, background: true))
                {
                    if (response.IsSuccessStatusCode) return;
                    var retry = response.Headers.RetryAfter;
                    if (response.StatusCode is not (HttpStatusCode.NotFound or HttpStatusCode.ServiceUnavailable) || retry is null)
                    {
                        await EnsureSuccessAsync(response, timeout.Token);
                        return;
                    }
                    var suggested = retry.Delta ?? (retry.Date is { } retryAt ? retryAt - DateTimeOffset.UtcNow : TimeSpan.Zero);
                    wait = TimeSpan.FromMilliseconds(Math.Clamp(suggested.TotalMilliseconds, delay.TotalMilliseconds, 2000));
                }
                waiting?.Invoke();
                await Task.Delay(wait, timeout.Token);
                delay = TimeSpan.FromMilliseconds(Math.Min(delay.TotalMilliseconds * 2, 2000));
            }
        }
        catch (OperationCanceledException) when (!cancellationToken.IsCancellationRequested)
        {
            throw new HttpRequestException("The recording stream is still being prepared.");
        }
    }

    public async Task CheckPlaybackStreamAsync(string path, CancellationToken cancellationToken, bool background = false)
    {
        using var response = await SendAsync(HttpMethod.Head, path, null, cancellationToken, background: background);
        await EnsureSuccessAsync(response, cancellationToken);
    }

    // Background refreshes: null when the list has not changed since this connection last read it.
    public async Task<List<MusicTrack>?> GetLibraryIfChangedAsync(CancellationToken cancellationToken = default, bool background = false) =>
        (await GetIfChangedAsync<LibraryResponse>("/api/library", cancellationToken, background))?.Materialize();

    public async Task<List<MusicPlaylist>?> GetPlaylistsIfChangedAsync(CancellationToken cancellationToken = default, bool background = false) =>
        (await GetIfChangedAsync<PlaylistsResponse>("/api/playlists", cancellationToken, background))?.Playlists;

    public void ForgetLibraryTag() { lock (listTags) listTags.Remove("/api/library"); }
    public void ForgetPlaylistsTag() { lock (listTags) listTags.Remove("/api/playlists"); }

    private async Task<T?> GetIfChangedAsync<T>(string path, CancellationToken cancellationToken, bool background) where T : ListResponse
    {
        string? tag = null;
        // Keep probing for lite support after a legacy response, without sending its full-list ETag.
        lock (listTags)
            if (listTags.TryGetValue(path, out var cached) && cached.Lite) tag = cached.Tag;
        using var measurement = MeasureRequest();
        using var response = await SendAsync(HttpMethod.Get, path + "?lite=1", null, cancellationToken, ifNoneMatch: tag, background: background, measurement: measurement);
        if (response.StatusCode == System.Net.HttpStatusCode.NotModified && tag is not null) return null;
        await EnsureSuccessAsync(response, cancellationToken, measurement);
        var value = await ReadMeasuredJsonAsync<T>(response.Content, cancellationToken, measurement)
            ?? throw new InvalidDataException("The server returned no data.");
        lock (listTags)
        {
            if (response.Headers.ETag is { } etag) listTags[path] = (value.Lite, etag.ToString());
            else listTags.Remove(path);
        }
        return value;
    }

    public async Task<List<MusicPlaylist>> GetPlaylistsAsync(CancellationToken cancellationToken = default) =>
        (await RequestJsonAsync<PlaylistsResponse>(HttpMethod.Get, "/api/playlists?lite=1", null, cancellationToken)).Playlists;

    // Lead is the number of seconds until playback, for prioritizing audio preparation.
    public async Task<MusicTrack> GetPlaybackInfoAsync(MusicTrack track, string quality, CancellationToken token,
        double lead = 0, bool background = false, bool stream = false, string? action = null)
    {
        if (!IsLibraryRecordingId(track.Id) || track.PlaybackInfoUrl != $"/api/library/{track.Id}/playback-info"
            || quality is not ("max" or "normal" or "low" or "high"))
            throw new InvalidDataException("Playback information is unavailable for this recording.");
        var url = $"{track.PlaybackInfoUrl}?quality={quality}&lead={Math.Clamp(lead, 0, 3600).ToString("0", System.Globalization.CultureInfo.InvariantCulture)}";
        if (stream) url += "&stream=1";
        if (action is not null) url += "&play_action=" + Uri.EscapeDataString(action);
        var info = await RequestJsonAsync<MusicTrack>(HttpMethod.Get, url, cancellationToken: token, background: background);
        if (info.Id != track.Id) throw new InvalidDataException("The playback information does not match this recording.");
        return info;
    }

    public async Task<MusicPlaylist> CreatePlaylistAsync(string name, CancellationToken cancellationToken = default) =>
        (await RequestJsonAsync<PlaylistResponse>(HttpMethod.Post, "/api/playlists", new { name }, cancellationToken)).Playlist;

    public async Task<MusicPlaylist> UpdatePlaylistAsync(string id, int revision, object mutation, CancellationToken cancellationToken = default, string? ownerId = null)
    {
        var body = JsonSerializer.SerializeToElement(mutation, JsonOptions).EnumerateObject()
            .ToDictionary(p => p.Name, p => (object?)p.Value);
        body["revision"] = revision;
        if (!string.IsNullOrEmpty(ownerId)) body["owner_id"] = ownerId;
        return (await RequestJsonAsync<PlaylistResponse>(HttpMethod.Patch, PlaylistPath(id), body, cancellationToken)).Playlist;
    }

    public async Task DeletePlaylistAsync(string id, int revision, string ownerId, CancellationToken cancellationToken = default)
    {
        using var response = await SendAsync(HttpMethod.Delete, PlaylistPath(id), JsonContent.Create(new { revision, owner_id = ownerId }), cancellationToken);
        await EnsureSuccessAsync(response, cancellationToken);
    }

    // ---- Files: the server's own error text matters here, so these return status and body as they are. ----
    public async Task<(int Status, string Body)> FilesRequestAsync(HttpMethod method, string path, string? json, CancellationToken cancellationToken = default)
    {
        using var measurement = MeasureRequest();
        using var response = await SendAsync(method, path, json is null ? null : new StringContent(json, System.Text.Encoding.UTF8, "application/json"), cancellationToken, measurement: measurement);
        return ((int)response.StatusCode, await ReadMeasuredStringAsync(response.Content, cancellationToken, measurement));
    }

    public async Task<(int Status, string Body)> UploadFileAsync(string space, string folder, string name, Stream content, long length, Action<long> progress, CancellationToken cancellationToken = default)
    {
        var path = "/api/files/upload?space=" + Uri.EscapeDataString(space) + "&path=" + Uri.EscapeDataString(folder) + "&name=" + Uri.EscapeDataString(name);
        using var body = new ProgressContent(content, length, progress);
        using var measurement = MeasureRequest();
        using var response = await SendAsync(HttpMethod.Put, path, body, cancellationToken, measurement: measurement);
        return ((int)response.StatusCode, await ReadMeasuredStringAsync(response.Content, cancellationToken, measurement));
    }

    public Task<HttpResponseMessage> OpenFileAsync(string space, string path, CancellationToken cancellationToken = default) =>
        SendAsync(HttpMethod.Get, "/api/files/download?space=" + Uri.EscapeDataString(space) + "&path=" + Uri.EscapeDataString(path), null, cancellationToken);

    public async IAsyncEnumerable<T> WatchJobStatusAsync<T>(string path,
        [System.Runtime.CompilerServices.EnumeratorCancellation] CancellationToken token = default)
    {
        using var measurement = MeasureRequest();
        using var response = await SendAsync(HttpMethod.Get, path + "?watch=1", null, token, background: true, measurement: measurement);
        await EnsureSuccessAsync(response, token, measurement);
        if (response.Content.Headers.ContentType?.MediaType != "application/x-ndjson")
        {
            var value = await ReadMeasuredJsonAsync<T>(response.Content, token, measurement)
                ?? throw new InvalidDataException("The server returned no job status.");
            measurement?.Dispose();
            yield return value;
            yield break;
        }
        measurement?.Dispose();
        using var reader = new StreamReader(await response.Content.ReadAsStreamAsync(token));
        while (await reader.ReadLineAsync(token) is { } line)
            if (line.Length > 0 && JsonSerializer.Deserialize<T>(line, JsonOptions) is { } value)
                yield return value;
    }

    public async Task<JsonElement> UploadAudioAsync(Stream file, long size, string filename, string title, string artist, string album, IProgress<DownloadProgress>? progress = null, CancellationToken cancellationToken = default, MusicPlaylist? playlist = null, bool showInAdditions = false)
    {
        if (size <= 0) throw new ArgumentException("Choose a nonempty audio file.");
        using var form = new MultipartFormDataContent();
        form.Add(new AudioUploadContent(file, size, progress), "file", Path.GetFileName(filename));
        form.Add(new StringContent("true"), "read_tags");
        if (playlist is not null)
        {
            form.Add(new StringContent(playlist.Id), "playlist_id");
            form.Add(new StringContent(playlist.OwnerId), "playlist_owner");
        }
        if (showInAdditions) form.Add(new StringContent("true"), "show_in_additions");
        form.Add(new StringContent(title), "title"); form.Add(new StringContent(artist), "artist"); form.Add(new StringContent(album), "album");
        using var measurement = MeasureRequest();
        using var response = await SendAsync(HttpMethod.Post, "/api/uploads", form, cancellationToken, measurement: measurement);
        await EnsureSuccessAsync(response, cancellationToken, measurement);
        return await ReadMeasuredJsonAsync<JsonElement>(response.Content, cancellationToken, measurement);
    }

    public Task<HttpResponseMessage> OpenDownloadAsync(MusicTrack track, long offset, CancellationToken cancellationToken = default, bool background = false)
    {
        if (track.NeedsDownloadMetadata) throw new InvalidDataException("The download requires playback information.");
        return SendAsync(HttpMethod.Get, track.DownloadUrl, null, cancellationToken, offset, track.DownloadSha256, background: background);
    }

    public Task<AppRelease> GetAppReleaseAsync(string platform, CancellationToken cancellationToken = default) =>
        RequestJsonAsync<AppRelease>(HttpMethod.Get, "/api/app-updates/" + Uri.EscapeDataString(platform), cancellationToken: cancellationToken, background: true);

    public async Task<HttpResponseMessage> OpenAppUpdateAsync(AppRelease release, CancellationToken cancellationToken = default, long offset = 0)
    {
        var response = await SendAsync(HttpMethod.Get, release.DownloadUrl, null, cancellationToken, offset);
        try
        {
            await EnsureSuccessAsync(response, cancellationToken);
            return response;
        }
        catch { response.Dispose(); throw; }
    }

    public Task<SongLyrics> GetLyricsAsync(string id, CancellationToken cancellationToken = default, bool background = false)
    {
        if (!Regex.IsMatch(id, "^(?:[A-Za-z0-9_-]{11}|local-[0-9a-f]{16})$")) throw new ArgumentException("Invalid recording identifier.");
        return RequestJsonAsync<SongLyrics>(HttpMethod.Get, "/api/library/" + id + "/lyrics", cancellationToken: cancellationToken, background: background);
    }

    public async Task<string> GetArtworkAsync(string id, CancellationToken cancellationToken = default)
    {
        if (!Regex.IsMatch(id, "^[A-Za-z0-9_-]{11}$")) throw new ArgumentException("Invalid recording identifier.");
        return await GetImageAsync("/api/artwork/" + id, cancellationToken);
    }

    public async Task<string> GetImageAsync(string path, CancellationToken cancellationToken = default, bool favicon = false)
    {
        using var measurement = MeasureRequest();
        using var response = await SendAsync(HttpMethod.Get, path, null, cancellationToken, background: true, measurement: measurement);
        await EnsureSuccessAsync(response, cancellationToken, measurement);
        try { return await ReadImageAsync(response, cancellationToken, favicon, measurement); }
        catch
        {
            if (measurement is not null) measurement.Failed = true;
            throw;
        }
    }

    private static async Task<string> ReadImageAsync(HttpResponseMessage response, CancellationToken cancellationToken,
        bool favicon, RequestMeasurement? measurement)
    {
        var mime = response.Content.Headers.ContentType?.MediaType?.ToLowerInvariant();
        var maximum = favicon ? 64 * 1024 : 2 * 1024 * 1024;
        var supported = favicon ? mime is "image/png" or "image/x-icon" : mime is "image/jpeg" or "image/png" or "image/webp";
        if (!supported || response.Content.Headers.ContentLength > maximum)
            throw new InvalidDataException("The server returned unsupported artwork.");
        using var output = new MemoryStream();
        await using var input = await response.Content.ReadAsStreamAsync(cancellationToken);
        var buffer = new byte[8192];
        int count;
        while ((count = await input.ReadAsync(buffer, cancellationToken)) != 0)
        {
            if (measurement is not null) measurement.BytesRead += count;
            if (output.Length + count > maximum) throw new InvalidDataException("Artwork exceeds the size limit.");
            output.Write(buffer, 0, count);
        }
        var bytes = output.ToArray();
        var valid = mime switch
        {
            "image/jpeg" => bytes.Length >= 3 && bytes[0] == 255 && bytes[1] == 216 && bytes[2] == 255,
            "image/png" => bytes.AsSpan().StartsWith(new byte[] { 137, 80, 78, 71, 13, 10, 26, 10 }),
            "image/webp" => bytes.Length >= 12 && bytes.AsSpan(0, 4).SequenceEqual("RIFF"u8) && bytes.AsSpan(8, 4).SequenceEqual("WEBP"u8),
            "image/x-icon" => bytes.AsSpan().StartsWith(new byte[] { 0, 0, 1, 0 }),
            _ => false
        };
        if (!valid) throw new InvalidDataException("The server returned invalid artwork.");
        return "data:" + mime + ";base64," + Convert.ToBase64String(bytes);
    }

    private static string PlaylistPath(string id) => Regex.IsMatch(id, "^[A-Za-z0-9]{22}$")
        ? "/api/playlists/" + id : throw new ArgumentException("Invalid playlist identifier.");

    private abstract record ListResponse
    {
        public bool Lite { get; init; }
    }

    private sealed record LibraryResponse(List<MusicTrack> Results) : ListResponse
    {
        public List<MusicTrack> Materialize()
        {
            if (Lite)
                for (var index = 0; index < Results.Count; index++)
                    Results[index] = Results[index].WithLibraryLinks();
            return Results;
        }
    }

    private sealed record PlaylistsResponse(List<MusicPlaylist> Playlists) : ListResponse;

    private sealed record PlaylistResponse(MusicPlaylist Playlist);
}
