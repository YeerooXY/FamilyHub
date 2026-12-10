using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using System.Text.Json.Serialization;
using FamilyHub.Client.Core;

namespace FamilyHub.App.Services;

public sealed partial class MusicSession
{
    private void EnsurePlaybackCaches()
    {
        if (string.IsNullOrEmpty(User) || string.IsNullOrEmpty(Server)) return;
        if (playbackCaches.Count == 0)
        {
            var uri = new Uri(Server);
            foreach (var (quality, folder) in PlaybackCacheTiers)
                playbackCaches[quality] = new OfflineLibrary(Path.Combine(FileSystem.CacheDirectory, folder), uri, User);
        }
    }

    private OfflineLibrary? PlaybackCache
    {
        get
        {
            EnsurePlaybackCaches();
            return playbackCaches.GetValueOrDefault(ActiveStreamingQuality);
        }
    }

    public static string TierVersion(string quality) => quality switch
    {
        "low" => "opus48-v2",
        "normal" => "opus96-v2",
        "high" => "opus160-v2",
        _ => throw new ArgumentException("Choose Low, Normal or High quality.")
    };

    public void PinPlayback(string? trackId) => Volatile.Write(ref playingCacheId, trackId);

    public void PinPreparingPlayback(string? trackId) => Volatile.Write(ref preparingCacheId, trackId);

    public void PinUpcomingPlayback(string? trackId) => Volatile.Write(ref upcomingCacheId, trackId);

    public void PinPreparingNextPlayback(string? trackId) => Volatile.Write(ref preparingNextCacheId, trackId);

    private bool PlaybackPinned(string trackId) =>
        Volatile.Read(ref playingCacheId) == trackId || Volatile.Read(ref preparingCacheId) == trackId ||
        Volatile.Read(ref upcomingCacheId) == trackId || Volatile.Read(ref preparingNextCacheId) == trackId;

    public async Task<string?> GetKeptPlaybackPathAsync(MusicTrack track, CancellationToken token, bool background = false)
    {
        token.ThrowIfCancellationRequested();
        var version = accountVersion;
        if (track.IsDeezerSuggestion || Offline is not { } offline || offline.GetDownloadedTrack(track.Id) is not { } saved)
            return null;
        track = CurrentRecording(track);
        if (Connected)
        {
            if (track.Preparing) return null;
            try { track = await PlaybackEditionAsync(track, OnlineApi(), "max", token, background: background); }
            catch (FamilyHubApiException error) when (error.StatusCode is 404 or 503) { return null; }
            EnsureCurrent(version);
            var sourceHash = string.IsNullOrEmpty(saved.PlaybackSourceSha256) ? saved.DownloadSha256 : saved.PlaybackSourceSha256;
            if (track.NeedsDownloadMetadata || !sourceHash.Equals(track.DownloadSha256, StringComparison.OrdinalIgnoreCase)) return null;
        }
        var path = await offline.GetVerifiedDownloadedPathAsync(saved, token);
        EnsureCurrent(version);
        if (path is not null) playbackRecords[path] = saved;
        return path;
    }

    public async Task<string?> GetCachedPlaybackPathAsync(MusicTrack track, CancellationToken cancellationToken = default, bool background = false)
    {
        cancellationToken.ThrowIfCancellationRequested();
        var version = accountVersion;
        var quality = ActiveStreamingQuality;
        var cache = PlaybackCache;
        if (cache is null || !track.Saved || cache.GetDownloadedTrack(track.Id) is not { } cached) return null;
        if (track.NeedsDownloadMetadata)
        {
            if (!Connected) track = cached;
            else
            {
                if (track.Preparing) return null;
                try { track = await PlaybackEditionAsync(track, OnlineApi(), quality, cancellationToken, background: background); }
                catch (FamilyHubApiException error) when (error.StatusCode is 404 or 503) { return null; }
            }
        }
        else if (quality != "max" && cached.PlaybackSourceSha256 == track.DownloadSha256
            && (!Connected || cached.PlaybackVersion == TierVersion(quality)))
        {
            track = cached;
        }
        string? path;
        try { path = await cache.GetVerifiedDownloadedPathAsync(track, cancellationToken); }
        catch (InvalidDataException) { return null; }
        EnsureCurrent(version);
        if (path is not null) { playbackRecords[path] = track; TouchPlayback(path); }
        return path;
    }

    public bool CanStream => true;

    public static bool IsStream(string source) => source.StartsWith("https://", StringComparison.Ordinal);

    public async Task<string> StreamPlaybackAsync(MusicTrack track, double lead, CancellationToken cancellationToken, bool background = false, string? action = null)
    {
        var api = OnlineApi();
        var version = accountVersion;
        cancellationToken.ThrowIfCancellationRequested();
        if (track.PlaybackVersion is "preview-hls" or "preview-source" && track.StreamUrl.Length > 0)
        {
            var preview = api.ResolveUri(track.StreamUrl).AbsoluteUri;
            long? notice = null;
            try
            {
                await api.WaitForRecordingStreamAsync(preview, cancellationToken, () =>
                {
                    if (action is not null && notice is null && !cancellationToken.IsCancellationRequested && version == accountVersion)
                    {
                        UpdateMessage("Opening the audio stream", "wait", playback: true);
                        notice = MessageRevision;
                        Changed?.Invoke();
                    }
                });
            }
            finally
            {
                if (version == accountVersion && notice == MessageRevision) SetMessage("");
            }
            cancellationToken.ThrowIfCancellationRequested();
            EnsureCurrent(version);
            playbackRecords[preview] = track;
            return preview;
        }
        track = CurrentRecording(track);
        var info = await api.GetPlaybackInfoAsync(track, ActiveStreamingQuality, cancellationToken, lead, background, stream: true, action: action);
        cancellationToken.ThrowIfCancellationRequested();
        EnsureCurrent(version);
        if (info.StreamUrl.Length == 0) throw new InvalidDataException("The stream link does not match this recording.");
        var stream = api.ResolveUri(info.StreamUrl).AbsoluteUri;
        if (lead <= 0)
        {
            await api.CheckPlaybackStreamAsync(stream, cancellationToken, background);
            EnsureCurrent(version);
        }
        playbackRecords[stream] = info;
        return stream;
    }

    public async Task<string> CachePlaybackAsync(MusicTrack track, CancellationToken cancellationToken, double lead = 0,
        bool background = false, bool upcoming = false)
    {
        track = CurrentRecording(track);
        cancellationToken.ThrowIfCancellationRequested();
        var local = await GetKeptPlaybackPathAsync(track, cancellationToken, background)
            ?? await GetCachedPlaybackPathAsync(track, cancellationToken, background);
        if (local is not null) return local;
        var api = OnlineApi();
        var version = accountVersion;
        var quality = ActiveStreamingQuality;
        EnsurePlaybackCaches();
        var cache = playbackCaches[quality];
        track = await PlaybackEditionAsync(track, api, quality, cancellationToken, lead, background);
        EnsureCurrent(version);
        if (upcoming)
        {
            var cachesForAdmission = playbackCaches.Values.ToArray();
            async Task<bool> FitsAsync()
            {
                long used = 0;
                foreach (var playbackCache in cachesForAdmission)
                    used += await playbackCache.GetDownloadedBytesAsync(cancellationToken);
                return track.DownloadSize <= PlaybackCacheLimitBytes - used;
            }

            if (track.DownloadSize <= 0 || track.DownloadSize > PlaybackCacheLimitBytes)
                throw new IOException("The upcoming song exceeds the playback cache limit.");
            if (!await FitsAsync())
            {
                await PrunePlaybackCacheAsync(cachesForAdmission, version, track.DownloadSize, cancellationToken);
                if (!await FitsAsync())
                    throw new IOException("The upcoming song exceeds the available playback cache space.");
            }
            EnsureCurrent(version);
            if (!CanCacheUpcoming || quality != ActiveStreamingQuality)
                throw new OperationCanceledException("The upcoming playback download policy changed.");
        }
        var path = await cache.DownloadAsync(track, api, cancellationToken, background: background, keepPartial: !upcoming);
        cancellationToken.ThrowIfCancellationRequested();
        EnsureCurrent(version);
        playbackRecords[path] = track;
        TouchPlayback(path);
        cachedEditions[track.Id] = string.IsNullOrEmpty(track.PlaybackSourceSha256) ? track.DownloadSha256 : track.PlaybackSourceSha256;
        // Cache maintenance must not delay handing verified audio to the player.
        var caches = playbackCaches.Values.ToArray();
        _ = Task.Run(async () => { await ReadPlaybackAvailabilityAsync(version, caches); await PrunePlaybackCacheAsync(caches, version); });
        return path;
    }

    private static async Task<MusicTrack> PlaybackEditionAsync(MusicTrack track, FamilyHubApi api, string quality, CancellationToken token, double lead = 0, bool background = false)
    {
        if (quality == "max" && !track.NeedsDownloadMetadata) return track;
        var edition = await api.GetPlaybackInfoAsync(track, quality, token, lead, background);
        if (edition.NeedsDownloadMetadata)
            throw new InvalidDataException("The server did not return verification metadata for this recording.");
        if (quality != "max" && !track.NeedsDownloadMetadata
            && edition.PlaybackSourceSha256 != track.DownloadSha256)
            throw new InvalidDataException("The playback copy does not match this recording.");
        return edition;
    }

    private async Task PrunePlaybackCacheAsync(OfflineLibrary[] caches, int version, long reserveBytes = 0,
        CancellationToken cancellationToken = default)
    {
        if (!await cacheMaintenance.WaitAsync(0, cancellationToken)) return;
        try
        {
            var entries = new List<(OfflineLibrary Cache, MusicTrack Track, string Path)>();
            foreach (var cache in caches)
                foreach (var track in await cache.ListDownloadsAsync(cancellationToken))
                    if (cache.GetDownloadedPath(track.Id) is { } path) entries.Add((cache, track, path));
            long retainedBytes = 0;
            foreach (var item in entries.OrderByDescending(item => File.GetLastAccessTimeUtc(item.Path)))
            {
                cancellationToken.ThrowIfCancellationRequested();
                retainedBytes += item.Track.DownloadSize;
                // Recent selections may still be opening; leave them for the next cleanup.
                if (retainedBytes <= PlaybackCacheLimitBytes - reserveBytes
                    || File.GetLastAccessTimeUtc(item.Path!) > DateTime.UtcNow.AddMinutes(-2)) continue;
                if (PlaybackPinned(item.Track.Id)) continue;
                try
                {
                    await item.Cache.RemoveDownloadAsync(item.Track.Id, cancellationToken, canRemove: () => !PlaybackPinned(item.Track.Id));
                    playbackRecords.TryRemove(item.Path, out _);
                    if (version == accountVersion && caches.All(cache => cache.GetDownloadedPath(item.Track.Id) is null))
                        cachedEditions.TryRemove(item.Track.Id, out _);
                }
                catch (IOException) { }
            }
        }
        catch (Exception error) when (error is IOException or UnauthorizedAccessException) { }
        finally { cacheMaintenance.Release(); }
        await ReadPlaybackAvailabilityAsync(version, caches);
    }

    private static void TouchPlayback(string path)
    {
        try { File.SetLastAccessTimeUtc(path, DateTime.UtcNow); }
        catch (Exception error) when (error is IOException or UnauthorizedAccessException) { }
    }

    public async Task<MusicTrack> EnsureServerRecordingAsync(MusicTrack track, CancellationToken cancellationToken, bool allowPreview = false,
        bool background = false, bool prefetch = false, string? action = null, bool fallback = false)
    {
        var current = CurrentRecording(track);
        if (!fallback && !string.IsNullOrEmpty(current.DownloadUrl)) return current;
        var version = accountVersion;
        var api = OnlineApi();
        track = await api.MatchRecommendationAsync(track, cancellationToken, background);
        EnsureCurrent(version);
        current = CurrentRecording(track);
        var previewTrack = track.PlaybackVersion is "preview-hls" or "preview-source";
        if (!fallback && !string.IsNullOrEmpty(current.DownloadUrl)) return current;
        async Task<MusicTrack?> ReadRecordingAsync()
        {
            var fresh = await api.GetLibraryRecordingAsync(track.Id, cancellationToken);
            EnsureCurrent(version);
            if (fresh is not { Saved: true, DownloadUrl.Length: > 0 }) return null;
            if (libraryById.GetValueOrDefault(fresh.Id) != fresh)
            {
                var updated = Library.ToList();
                var index = updated.FindIndex(row => row.Id == fresh.Id);
                if (index < 0) updated.Add(fresh);
                else updated[index] = fresh;
                Library = updated;
                Changed?.Invoke();
            }
            return fresh;
        }
        if (fallback && (current.DownloadUrl.Length > 0 || current.Saved && !previewTrack))
            return await ReadRecordingAsync() ?? current;

        long? notice = null;
        void Waiting(string step)
        {
            if (!allowPreview || action is null || cancellationToken.IsCancellationRequested || version != accountVersion
                || (notice is not null && (notice != MessageRevision || Message == step))) return;
            UpdateMessage(step, "wait", playback: true);
            notice = MessageRevision;
            Changed?.Invoke();
        }
        try
        {
            RecordingJob job;
            try
            {
                var request = api.GetOrCreateRecordingJobAsync(track, cancellationToken, background, prefetch, action, fallback);
                if (!request.IsCompleted && !fallback) Waiting("Requesting audio");
                job = await request;
            }
            catch (FamilyHubApiException error) when (fallback && error.StatusCode == 404)
            {
                return await ReadRecordingAsync() ?? throw new InvalidOperationException("The recording is unavailable.", error);
            }
            var elapsed = System.Diagnostics.Stopwatch.StartNew();
            while (true)
            {
                EnsureCurrent(version);
                cancellationToken.ThrowIfCancellationRequested();
                if (job.SourceId != track.Id) throw new InvalidDataException("The preparation job does not match this recording.");
                var stream = allowPreview ? job.PlayableStream(track, OperatingSystem.IsWindows(), fallback) : null;
                if (stream is not null && !((fallback || previewTrack) && job.Saved && !job.Active)) return stream;
                if (!job.Active)
                {
                    if (job.State is not "cancelled" || fallback)
                    {
                        var fresh = await ReadRecordingAsync();
                        if (fresh is not null) return fresh;
                    }
                    if (stream is not null) return stream;
                    throw new InvalidOperationException(string.IsNullOrWhiteSpace(job.Message) || job.State == "done"
                        ? "The server could not prepare this recording." : job.Message);
                }
                Waiting(job.State == "queued" ? "Waiting for the server" : job.Phase switch
                {
                    "fetch" => "Downloading audio",
                    "import" => "Opening the original audio",
                    "prepare" => "Opening the original audio",
                    _ => "Checking the audio file"
                });
                await Task.Delay(elapsed.Elapsed < TimeSpan.FromSeconds(10) ? 1000 : 2500, cancellationToken);
                job = await api.GetRecordingJobAsync(job.Id, cancellationToken);
            }
        }
        finally
        {
            if (version == accountVersion && notice == MessageRevision) SetMessage("");
        }
    }
}
