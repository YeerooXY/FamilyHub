using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using System.Text.Json.Serialization;
using FamilyHub.Client.Core;

namespace FamilyHub.App.Services;

public sealed partial class MusicSession
{
    private int qualityAccount = -1;
    private long qualityRevision;
    private List<BetterQualityJob> qualityJobs = [];
    private readonly HashSet<string> qualityStarts = [];
    public event Action? BetterQualityChanged;
    public IReadOnlyList<BetterQualityJob> BetterQualityJobs => qualityAccount == accountVersion ? qualityJobs : [];

    public TrackQuality? RecordingQuality(MusicTrack track)
    {
        if (Connected && qualityAccount == accountVersion && !libraryById.ContainsKey(track.Id)
            && qualityJobs.FirstOrDefault(job => job.SourceId == track.Id && job.NewSourceId is not null)?.NewSourceId is { } replacement
            && libraryById.TryGetValue(replacement, out var updated))
            return updated.Quality;
        return CurrentRecording(track).Quality ?? track.Quality;
    }

    public bool BetterQualityBlocked(string id) => qualityAccount == accountVersion &&
        (qualityStarts.Contains(id) || qualityJobs.FirstOrDefault(job => job.SourceId == id)?.BlocksStart == true);

    public string BetterQualityRowKey(string id) => qualityAccount == accountVersion
        && qualityJobs.FirstOrDefault(job => job.NewSourceId == id) is { } replacement
        && !libraryById.ContainsKey(replacement.SourceId) ? replacement.SourceId : id;

    public async Task<BetterQualityJob?> StartBetterQualityAsync(MusicTrack track, CancellationToken token)
    {
        var api = Api;
        if (api is null || !Connected || !CurrentRecording(track).Saved || RecordingQuality(track)?.Lossless == true
            || BetterQualityBlocked(track.Id)) return null;
        var version = accountVersion;
        if (qualityAccount != version)
        {
            qualityAccount = version;
            qualityJobs = [];
            qualityStarts.Clear();
        }
        qualityStarts.Add(track.Id);
        BetterQualityChanged?.Invoke();
        try
        {
            var job = await api.StartBetterQualityAsync(track.Id, token);
            EnsureCurrent(version);
            if (!ReferenceEquals(api, Api)) return null;
            qualityJobs = [job, .. qualityJobs.Where(previous => previous.Id != job.Id)];
            qualityRevision++;
            return job;
        }
        finally
        {
            if (version == accountVersion)
            {
                qualityStarts.Remove(track.Id);
                BetterQualityChanged?.Invoke();
            }
        }
    }

    internal async Task UpdateBetterQualityAsync(CancellationToken token)
    {
        if (!Connected || Api is not { } api) return;
        var version = accountVersion;
        var revision = qualityRevision;
        var jobs = await api.GetBetterQualityAsync(token);
        token.ThrowIfCancellationRequested();
        EnsureCurrent(version);
        if (revision != qualityRevision || !ReferenceEquals(api, Api)) return;
        if (qualityAccount == version && qualityJobs.SequenceEqual(jobs)) return;
        if (qualityAccount != version) qualityStarts.Clear();
        qualityAccount = version;
        qualityJobs = jobs;
        BetterQualityChanged?.Invoke();
    }

    public DownloadProgress? Progress { get; private set; }

    public event Action? DownloadProgressChanged;

    public string? DownloadingId { get; private set; }

    public string DownloadStatus { get; private set; } = "";

    // The parts of DownloadStatus, so the page can show it in the interface language.
    public int DownloadIndex { get; private set; }

    public int DownloadCount { get; private set; }

    public string DownloadTitle { get; private set; } = "";

    public bool WaitingForDeviceDownload(MusicTrack track) => pendingDeviceDownloads.Contains(track.Id);

    public long DownloadedBytes { get; private set; }

    public bool KeptOnDevice(MusicTrack track) => downloadsById.ContainsKey(track.Id);

    private async Task ReadPlaybackAvailabilityAsync(int version, OfflineLibrary[] caches)
    {
        try
        {
            var tracks = new List<MusicTrack>();
            foreach (var cache in caches)
                tracks.AddRange(await cache.ListDownloadsAsync());
            if (version != accountVersion) return;
            cachedEditions.Clear();
            foreach (var track in tracks)
                cachedEditions[track.Id] = string.IsNullOrEmpty(track.PlaybackSourceSha256) ? track.DownloadSha256 : track.PlaybackSourceSha256;
            Volatile.Write(ref cachedHashes, tracks.GroupBy(t => t.Id).ToDictionary(g => g.Key,
                g => g.Select(t => string.IsNullOrEmpty(t.PlaybackSourceSha256) ? t.DownloadSha256 : t.PlaybackSourceSha256).ToHashSet()));
            Volatile.Write(ref cachedTracks, tracks.ToArray());
            Interlocked.Exchange(ref cachedBytes, tracks.Sum(t => t.DownloadSize));
            Changed?.Invoke();
        }
        catch (Exception error) when (error is IOException or UnauthorizedAccessException) { }
    }

    public bool OnThisDevice(MusicTrack track)
    {
        if (KeptOnDevice(track)) return true;
        if (!Volatile.Read(ref cachedHashes).TryGetValue(track.Id, out var editions)) return false;
        var current = CurrentRecording(track);
        return !Connected || current.NeedsDownloadMetadata || editions.Contains(current.DownloadSha256);
    }

    public async Task ReadDownloadsAsync()
    {
        if (Offline is not { } offline) return;
        var version = accountVersion;
        await downloadIndex.WaitAsync();
        try
        {
            var downloads = await offline.ListDownloadsAsync();
            if (version != accountVersion) return;
            Downloads = downloads;
            DownloadedBytes = downloads.Sum(t => t.DownloadSize);
        }
        finally { downloadIndex.Release(); }
        Changed?.Invoke();
    }

    public async Task DownloadAsync(IEnumerable<MusicTrack> tracks)
    {
        FamilyHubApi api;
        OfflineLibrary offline;
        CancellationTokenSource cancellation;
        int version;
        await connectionLock.WaitAsync();
        try
        {
            if (!Connected || Api is null || Offline is null) throw new InvalidOperationException("Connect to download songs.");
            if (downloadCancellation is not null) throw new InvalidOperationException("A download is already running.");
            api = Api; offline = Offline; version = accountVersion;
            cancellation = downloadCancellation = new CancellationTokenSource();
            DownloadFailure = null;
        }
        finally { connectionLock.Release(); }
        using var cancellationScope = cancellation;
        var quality = DownloadQuality;
        var networkPaused = false;
        void NetworkChanged(object? sender, Microsoft.Maui.Networking.ConnectivityChangedEventArgs args)
        {
            if (DownloadsWifiOnly && !HomeConnection) { networkPaused = true; cancellation.Cancel(); }
        }
        Microsoft.Maui.Networking.Connectivity.Current.ConnectivityChanged += NetworkChanged;
        try
        {
            EnsurePlaybackCaches();
            var selected = tracks.Select(CurrentRecording).DistinctBy(t => t.Id).ToList();
            pendingDeviceDownloads = System.Collections.Immutable.ImmutableHashSet.CreateRange(selected.Select(track => track.Id));
            for (var index = 0; index < selected.Count; index++)
            {
                var original = selected[index];
                pendingDeviceDownloads = pendingDeviceDownloads.Remove(original.Id);
                DownloadingId = original.Id; Progress = null;
                DownloadStatus = $"Downloading {index + 1} of {selected.Count}: {original.Title}";
                (DownloadIndex, DownloadCount, DownloadTitle) = (index + 1, selected.Count, original.Title);
                Changed?.Invoke();
                cancellation.Token.ThrowIfCancellationRequested();
                if (DownloadsWifiOnly && !HomeConnection)
                    throw new InvalidOperationException("Connect to Wi-Fi or Ethernet to keep songs offline, or turn off Wi-Fi-only downloads in settings.");
                MusicTrack track;
                using (var preparation = CancellationTokenSource.CreateLinkedTokenSource(cancellation.Token))
                {
                    preparation.CancelAfter(TimeSpan.FromMinutes(10));
                    var recording = await EnsureServerRecordingAsync(original, preparation.Token, background: true, prefetch: true);
                    track = await PlaybackEditionAsync(recording, api, quality, preparation.Token, lead: 1, background: true);
                }
                EnsureCurrent(version);
                Progress = new(0, track.DownloadSize);
                DownloadProgressChanged?.Invoke();
                await offline.DownloadAsync(track, api, cancellation.Token,
                    new Progress<DownloadProgress>(value =>
                    {
                        if (version != accountVersion || !ReferenceEquals(downloadCancellation, cancellation) || DownloadingId != track.Id) return;
                        Progress = value; DownloadProgressChanged?.Invoke();
                    }), playbackCaches.GetValueOrDefault(quality));
                await downloadIndex.WaitAsync();
                try
                {
                    EnsureCurrent(version);
                    Downloads = Downloads.Where(t => t.Id != track.Id).Append(track).ToList();
                    DownloadedBytes = Downloads.Sum(t => t.DownloadSize);
                }
                finally { downloadIndex.Release(); }
                Changed?.Invoke();
            }
            if (version == accountVersion) UpdateMessage(selected.Count == 1 ? "Song downloaded." : "Songs downloaded.", "success");
        }
        catch (Exception) when (cancellation.IsCancellationRequested)
        { if (version == accountVersion) UpdateMessage(networkPaused ? "Download paused. Connect to Wi-Fi, then download again." : "Download paused. Download again to resume.", "warning"); }
        catch (Exception error)
        {
            if (version == accountVersion && DownloadingId is { } id)
                DownloadFailure = (id, DownloadErrorMessage(error));
            throw;
        }
        finally
        {
            Microsoft.Maui.Networking.Connectivity.Current.ConnectivityChanged -= NetworkChanged;
            pendingDeviceDownloads = [];
            downloadCancellation = null; DownloadingId = null; Progress = null; DownloadStatus = ""; DownloadCount = 0; Changed?.Invoke();
        }
    }

    public static string DownloadErrorMessage(Exception error) => error switch
    {
        FamilyHubApiException { StatusCode: 401 } => "Sign in to the server again.",
        FamilyHubApiException or HttpRequestException => "The server could not send the audio. Check the connection.",
        OperationCanceledException => "The download timed out.",
        InvalidDataException => "The audio did not pass verification.",
        EndOfStreamException => "The audio transfer was interrupted.",
        IOException or UnauthorizedAccessException => "The device could not save the audio. Check available storage.",
        InvalidOperationException => error.Message,
        _ => "The song could not be downloaded."
    };

    public void CancelDownload() => downloadCancellation?.Cancel();

    public Task RemoveDownloadAsync(MusicTrack track) => RemoveDownloadsAsync([track]);

    public async Task RemoveDownloadsAsync(IReadOnlyList<MusicTrack> tracks)
    {
        if (DownloadingId is { } id && tracks.Any(track => track.Id == id))
            throw new InvalidOperationException("Pause this download before removing it.");
        if (Offline is not { } offline || tracks.Count == 0) return;
        var version = accountVersion;
        try
        {
            foreach (var track in tracks)
            {
                EnsureCurrent(version);
                await offline.RemoveDownloadAsync(track.Id);
            }
        }
        finally
        {
            if (version == accountVersion) await ReadDownloadsAsync();
        }
        if (version == accountVersion) SetMessage(tracks.Count == 1 ? "Song removed from this device." : "Songs removed from this device.", "success");
    }
}
