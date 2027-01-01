using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using System.Text.Json.Serialization;
using FamilyHub.Client.Core;

namespace FamilyHub.App.Services;

public sealed partial class MusicSession
{
    private const string PlaybackDiagnosticsPath = "/api/playback/diagnostics";
    private readonly Func<Uri, FamilyHubApi> createApi;
    public MusicSession() : this(origin => new FamilyHubApi(origin)) => AttachPlatformReports();
    internal MusicSession(Func<Uri, FamilyHubApi> createApi) => this.createApi = createApi;
    public event Action? Changed;
    public FamilyHubApi? Api { get; private set; }
    public OfflineLibrary? Offline { get; private set; }
    public string Server { get; private set; } = "";
    public string User { get; private set; } = "";
    public string ProfileName { get; private set; } = "";
    public List<ListenerProfile> Profiles { get; private set; } = [];
    public bool NeedsProfileSelection { get; private set; }
    public ListenerPreferences PlaybackPreferences { get; private set; } = new();
    public bool MoviesEnabled { get; private set; }
    public bool ServerHealthAdmin { get; private set; }
    public bool Connected { get; private set; }
    private long? lastServerAnswer, reconnectUntil;
    private bool restartAnnounced;
    public bool ReconnectingToServer => reconnectUntil is not null;
    public string? ServerStatusMessage => ReconnectingToServer ? "Reconnecting to the server..."
        : restartAnnounced ? "The server will restart in a moment. Music keeps playing from downloaded or cached songs." : null;
    // The strip over the page has room for the first sentence; screen readers hear the whole message.
    public string? ServerStatusTitle => restartAnnounced && !ReconnectingToServer ? "The server will restart in a moment." : ServerStatusMessage;
    private bool uiActive = true;
    public event Action? UiActiveChanged;
    public bool UiActive
    {
        get => uiActive;
        set
        {
            if (uiActive == value) return;
            uiActive = value;
            if (value) FlushPlaybackDiagnostics();
            UiActiveChanged?.Invoke();
        }
    }
    public int IdleHeartbeatSeconds { get; set; } = 5;
    public bool HandoffPending { get; set; }
    public bool Ready { get; private set; }
    public string Message { get; private set; } = "";
    public string MessageLevel { get; private set; } = "info";
    public long MessageRevision { get; private set; }
    public bool PlaybackMessage { get; private set; }
    private List<MusicTrack> library = [];
    private Dictionary<string, MusicTrack> libraryById = [];
    public List<MusicTrack> Library { get => library; private set { library = value; libraryById = value.DistinctBy(t => t.Id).ToDictionary(t => t.Id); } }
    private List<MusicTrack> downloads = [];
    private Dictionary<string, MusicTrack> downloadsById = [];
    public List<MusicTrack> Downloads { get => downloads; private set { downloads = value; downloadsById = value.DistinctBy(t => t.Id).ToDictionary(t => t.Id); } }
    private List<MusicPlaylist> playlists = [];
    // Albums played from Albums are kept by the server for their downloads but listed nowhere until saved (12 Dec 2026),
    // so every playlist list and picker reads Playlists and only album pages read AlbumViews.
    public List<MusicPlaylist> Playlists
    {
        get => playlists;
        private set { playlists = value.Where(p => !p.AlbumView).ToList(); AlbumViews = value.Where(p => p.AlbumView).ToList(); }
    }
    public List<MusicPlaylist> AlbumViews { get; private set; } = [];
    /// <summary>A listed playlist or an album view, by owner and id.</summary>
    public MusicPlaylist? FindPlaylist(string ownerId, string id) =>
        playlists.FirstOrDefault(p => p.Id == id && p.OwnerId == ownerId) ?? AlbumViews.FirstOrDefault(p => p.Id == id && p.OwnerId == ownerId);
    internal long PlaylistsEditRevision { get; private set; }
    public (string TrackId, string Message)? DownloadFailure { get; private set; }
    private System.Collections.Immutable.ImmutableHashSet<string> pendingDeviceDownloads = [];
    private MusicTrack[] cachedTracks = [];
    private long cachedBytes;
    private Dictionary<string, HashSet<string>> cachedHashes = [];
    internal (object Index, object Tracks) PlaybackAvailability => (Volatile.Read(ref cachedHashes), Volatile.Read(ref cachedTracks));
    private readonly SemaphoreSlim artworkLoading = new(4, 4);
    public List<MusicTrack> DeviceTracks => Downloads.Concat(Volatile.Read(ref cachedTracks))
        .Where(OnThisDevice).DistinctBy(t => t.Id).OrderBy(t => t.Title, StringComparer.CurrentCultureIgnoreCase).ToList();
    public long DeviceBytes => DownloadedBytes + Interlocked.Read(ref cachedBytes);
    private CancellationTokenSource? downloadCancellation;
    private readonly SemaphoreSlim connectionLock = new(1, 1);
    private int accountVersion;
    private readonly Dictionary<string, OfflineLibrary> playbackCaches = [];
    private readonly System.Collections.Concurrent.ConcurrentDictionary<string, string> cachedEditions = new();
    private readonly System.Collections.Concurrent.ConcurrentDictionary<string, MusicTrack> playbackRecords = new();
    private const string EvenSongVolumeKey = "music:even-song-volume";
    public bool EvenSongVolume { get; private set; } = Preferences.Default.Get(EvenSongVolumeKey, true);
    private bool SavingMobileData => DataSaver && ConnectionKind.Current == "cellular";
    public string ActiveStreamingQuality => SavingMobileData ? "low" : HomeConnection ? StreamingQualityWifi : StreamingQualityMobile;
    private bool canWarmPlayback;
    internal bool CanWarmPlayback
    {
        get => canWarmPlayback && !SavingMobileData;
        set => canWarmPlayback = value;
    }
    // Android and Windows download the next song while the current one plays (Windows had no early download until 2.8.0,
    // so every song of a new queue started cold with a buffering pause). iPhone keeps the late warm-up.
    internal bool CanCacheUpcoming =>
#if ANDROID || WINDOWS
        HomeConnection && !DataSaver;
#else
        false;
#endif
    private static bool HomeConnection => Microsoft.Maui.Networking.Connectivity.Current.ConnectionProfiles.Any(
        p => p is Microsoft.Maui.Networking.ConnectionProfile.WiFi or Microsoft.Maui.Networking.ConnectionProfile.Ethernet)
        && !Microsoft.Maui.Networking.Connectivity.Current.ConnectionProfiles.Contains(Microsoft.Maui.Networking.ConnectionProfile.Cellular);
    private string? playingCacheId;
    private string? preparingCacheId;
    private string? upcomingCacheId, preparingNextCacheId;
    private readonly SemaphoreSlim cacheMaintenance = new(1, 1);
    private const string ConfigurationKey = "familyhub:connection:v1";

    private readonly string activityDevice = Guid.NewGuid().ToString("N");
    private ListeningJournal? listeningJournal;
    private MusicTrack? activityTrack;
    private sealed record Activity(bool Playing, double? Position, bool FollowingHost, string RemoteDeviceId,
        bool Background, string? Status, double? Duration, MusicTrack? Track, bool Force, double? Volume);
    private long lastActivity;
    private bool lastActivityPlaying, activityInFlight;
    private Activity? pendingActivity;
    private TaskCompletionSource? pendingActivityCompletion;
    private string lastActivityTrackId = "";
    private string? lastActivityStatus;
    private double? lastActivityDuration, lastActivityVolume;
    private string lastActivityRemoteDevice = "";
    private bool lastActivityFollowingHost;
    private FamilyHubApi? lastActivityApi;
    private long activitySequence, activationWatermark, lastActivityActivation;
    private long? playbackEpoch, localPlaybackEpoch;
    private long queueRevision, sentQueueRevision;
    private string[] queueIds = [];
    private IReadOnlyList<MusicTrack>? observedQueue;
    private string[]? sentQueueIds;
    private (bool? Shuffle, string? RepeatMode, bool? Autoplay, bool Radio) queueModes, sentQueueModes;
    private List<int> queuedPositions = [], sentQueuedPositions = [];
    private int sentQueueStart;
    private bool compactQueue = true;
    private int activityQueueIndex = -1;
    private readonly HashSet<string> pendingAcks = [];
    // Keep delivered handover IDs after acknowledgement so a retained command cannot restart playback.
    private readonly HashSet<string> handovers = [], controlsSeen = [];
    public Task RequestPlaybackCheckInAsync() => PlaybackCheckInRequested?.Invoke() ?? Task.CompletedTask;

    private static bool IsValidQuality(string quality) => quality is "low" or "normal" or "high" or "max";

    private readonly SemaphoreSlim historyGate = new(1, 1);
    private DateTime lastHistorySync;
    public long HistoryRevision { get; private set; }
    public string HistoryOwner => PreferenceKey(Server, User) + Preferences.Default.Get(HistoryKey + ":generation", "");
    private string HistoryKey => PreferenceKey(Server, User) + ":history-v1";
    private readonly object historyStorageLock = new();

    internal event Action<LibraryAddition>? LibraryAdditionUpdated;
    internal void ReportLibraryAddition(LibraryAddition job) => LibraryAdditionUpdated?.Invoke(job);

    private sealed record HistoryAck([property: JsonPropertyName("acknowledged")] List<string> Acknowledged);
    private sealed record HistoryClear([property: JsonPropertyName("cleared_at")] DateTimeOffset? ClearedAt);

    private static string PreferenceKey(string server, string user) => "familyhub:profile-prefs:" +
        Convert.ToHexString(SHA256.HashData(Encoding.UTF8.GetBytes(server + "\n" + user)));

    private string? profilePassword;
    private string ProfileSignInKey => PreferenceKey(Server, User) + ":sign-in";

    private void ForgetProfileSignIn()
    {
        profilePassword = null;
        if (User.Length == 0) return;
        try { SecureStorage.Default.Remove(ProfileSignInKey); }
        catch (Exception) { /* The device's credential store is unavailable. */ }
    }

    // A phone waking up or switching networks drops a request or two while the VPN reconnects.
    // Automatic refreshes try again a few times before saying the server is unavailable.
    private static readonly TimeSpan[] quietRetries = [TimeSpan.FromSeconds(3), TimeSpan.FromSeconds(8), TimeSpan.FromSeconds(20)];
    private bool retryingQuietly;

    // This month's top listener wears a crown on their picture everywhere in the app.
    public string? TopListenerId { get; private set; }
    private DateTime topListenerChecked;
    public void UpdateTopListener(ServerStatistics stats)
    {
        topListenerChecked = DateTime.UtcNow;
        var top = stats.Profiles.Where(p => p.MonthSeconds >= 60).OrderByDescending(p => p.MonthSeconds).ThenBy(p => p.Name).FirstOrDefault()?.Id;
        if (top == TopListenerId) return;
        TopListenerId = top; Changed?.Invoke();
    }
    private async Task RefreshTopListenerAsync(FamilyHubApi api, int version)
    {
        if (DateTime.UtcNow - topListenerChecked < TimeSpan.FromMinutes(10)) return;
        topListenerChecked = DateTime.UtcNow;
        try
        {
            using var timeout = new CancellationTokenSource(TimeSpan.FromSeconds(15));
            // The family statistics: server statistics are admin-only, so other profiles were refused every 10 minutes.
            var stats = await api.GetServerStatsAsync(timeout.Token, leaderboard: true, background: true);
            if (version == accountVersion) UpdateTopListener(stats);
        }
        catch (Exception error) when (error is HttpRequestException or FamilyHubApiException or OperationCanceledException or System.Text.Json.JsonException) { }
    }

    public async Task RefreshAsync(bool background = false)
    {
        if (Api is null || Offline is null) return;
        _ = RefreshTopListenerAsync(Api, accountVersion);
        var version = accountVersion;
        using var timeout = new CancellationTokenSource(TimeSpan.FromSeconds(20));
        try
        {
            await RefreshCatalogueAsync(timeout.Token, background);
            if (version != accountVersion) return;
            ServerAnswered(); UpdateMessage("", "info");
            if (MovieNotifications.Supported && MoviesEnabled && UiActive) _ = SyncMovieNotificationsAsync(version);
#if ANDROID || WINDOWS
            ReportPreviousExit();
#endif
            await SyncHistoryAsync();
            await ReadDownloadsAsync();
            await ReadPlaybackAvailabilityAsync(version, playbackCaches.Values.ToArray());
            if (version == accountVersion && Message is "Library updated."
                or "Server unavailable. Downloaded songs are available offline."
                or "Reconnect to your server. Downloaded songs are available offline.") SetMessage("");
        }
        catch (Exception error) { if (version == accountVersion) OfflineError(error); }
    }

    private int movieNotificationSync;
    private readonly string movieNotificationDevice = Guid.NewGuid().ToString("N");
    private const string EpisodeNotification = ":movie-notify-episodes", DownloadNotification = ":movie-notify-downloads";
    private const long NotificationsOff = -1;
    private static string MovieNotificationKey(string profile, bool episodes) => profile + (episodes ? EpisodeNotification : DownloadNotification);

    private readonly Dictionary<string, ScreenDataCache> screenCaches = [];
    internal ScreenDataCache? ScreenData => Api?.ScreenCache as ScreenDataCache;
    private readonly SemaphoreSlim catalogueRefresh = new(1, 1);
    private (int Version, DateTimeOffset At) libraryChecked, playlistsChecked;

    public Task RefreshCatalogueAsync(CancellationToken token, bool background = true) =>
        RefreshCatalogueAsync(token, background, null);

    internal async Task RefreshCatalogueForViewAsync(string view, CancellationToken token)
    {
        if (!Connected || Api?.UserName != User) return;
        using var timeout = CancellationTokenSource.CreateLinkedTokenSource(token);
        timeout.CancelAfter(TimeSpan.FromSeconds(8));
        try { await RefreshCatalogueAsync(timeout.Token, true, view); }
        catch (Exception error) when (error is HttpRequestException or FamilyHubApiException or OperationCanceledException
            or IOException or UnauthorizedAccessException or System.Text.Json.JsonException or ObjectDisposedException) { }
    }

    private static bool Recent((int Version, DateTimeOffset At) check, int version) =>
        check.Version == version && DateTimeOffset.UtcNow - check.At < TimeSpan.FromSeconds(30);

    private async Task RefreshCatalogueAsync(CancellationToken token, bool background, string? view)
    {
        if (Api is not { } api || Offline is not { } offline) return;
        var version = accountVersion;
        await catalogueRefresh.WaitAsync(token);
        var changed = false;
        try
        {
            EnsureCurrent(version);
            // Publish each conditional response so its ETag and the displayed snapshot advance together.
            if (view is null || (view is "Home" or "Library" or "Search") && !Recent(libraryChecked, version))
            {
                var previous = Library;
                var library = await api.GetLibraryIfChangedAsync(token, background);
                EnsureCurrent(version);
                if (!ReferenceEquals(Library, previous))
                    api.ForgetLibraryTag();
                else
                {
                    libraryChecked = (version, DateTimeOffset.UtcNow);
                    if (library is not null)
                    {
                        Library = library;
                        changed = true;
                        await offline.SaveLibraryAsync(library);
                    }
                }
            }
            if (view is null || (view is "Home" or "Playlists") && !Recent(playlistsChecked, version))
            {
                var edits = PlaylistsEditRevision;
                var playlists = await api.GetPlaylistsIfChangedAsync(token, background);
                EnsureCurrent(version);
                if (edits != PlaylistsEditRevision)
                    api.ForgetPlaylistsTag();
                else
                {
                    playlistsChecked = (version, DateTimeOffset.UtcNow);
                    if (playlists is not null)
                    {
                        Playlists = playlists;
                        changed = true;
                        await offline.SavePlaylistsAsync(playlists);
                    }
                }
            }
        }
        finally
        {
            catalogueRefresh.Release();
            if (changed && version == accountVersion) Changed?.Invoke();
        }
    }

    private void UpdateMessage(string message, string level, bool playback = false)
    {
        Message = message;
        MessageLevel = level;
        PlaybackMessage = playback;
        MessageRevision++;
    }
    public void SetMessage(string message, string level = "info", bool playback = false)
    {
        UpdateMessage(message, level, playback);
        Changed?.Invoke();
    }

    public bool OnServer(PlaylistTrack entry) => entry.State != "preparing" && entry.RecordingId is { Length: > 0 } id
        && (libraryById.TryGetValue(id, out var track) ? !track.Preparing
            : entry.State == "saved" && entry.Match is { Saved: true, DownloadUrl.Length: > 0 } saved && saved.Id == id);

    public MusicTrack? Resolve(PlaylistTrack entry)
    {
        if (entry.RecordingId is not { } id) return null;
        return ResolveRecording(id)
            ?? (Connected && entry.State == "saved" && entry.Match is { DownloadUrl.Length: > 0 } saved && saved.Id == id ? saved : null);
    }
    internal MusicTrack? ResolveRecording(string? id) =>
        id is null ? null : libraryById.GetValueOrDefault(id) ?? downloadsById.GetValueOrDefault(id);
    public MusicTrack CurrentRecording(MusicTrack track) =>
        libraryById.TryGetValue(track.Id, out var current) && (Connected
            || !current.NeedsDownloadMetadata && current.DownloadSha256 == track.DownloadSha256) ? current : track;

    public MusicTrack PlaybackRecording(MusicTrack track, string path)
    {
        if (IsStream(path)) return playbackRecords.TryRemove(path, out var stream) ? stream : track;
        var local = playbackRecords.GetValueOrDefault(path)
            ?? (!track.IsDeezerSuggestion && Offline?.GetDownloadedPath(track.Id) == path
                && downloadsById.TryGetValue(track.Id, out var saved) ? saved : track);
        if (track.Lufs is not null && track.TruePeak is not null && !string.IsNullOrEmpty(local.DownloadSha256)
            && local.DownloadSha256 == track.DownloadSha256)
            return local with { Lufs = track.Lufs, TruePeak = track.TruePeak, OverPeak = track.OverPeak };
        return local;
    }

    public string? LocalPath(MusicTrack track)
    {
        if (track.IsDeezerSuggestion) return null;
        track = CurrentRecording(track);
        var path = Offline?.GetDownloadedPath(track.Id);
        if (path is null || !Connected) return path;
        if (track.NeedsDownloadMetadata) return null;
        var saved = Downloads.FirstOrDefault(t => t.Id == track.Id);
        if (saved is not null)
        {
            var sourceHash = string.IsNullOrEmpty(saved.PlaybackSourceSha256) ? saved.DownloadSha256 : saved.PlaybackSourceSha256;
            if (sourceHash == track.DownloadSha256) return path;
        }
        // Keep old offline downloads, but fetch the current edition when connected.
        return path.EndsWith("." + track.DownloadSha256 + track.DownloadExtension,
            StringComparison.OrdinalIgnoreCase) ? path : null;
    }

    // Covers reach the page as short app addresses (fh-art/...), so the web view loads, decodes and
    // caches them itself instead of receiving every image as text through Blazor.
    private (string Account, string Scope) artworkScope = ("", "");
    public string ArtworkScope
    {
        get
        {
            var account = Server + "\n" + User;
            var known = artworkScope;
            if (known.Account == account && known.Scope.Length > 0) return known.Scope;
            var scope = Convert.ToHexString(SHA256.HashData(Encoding.UTF8.GetBytes(account)))[..12].ToLowerInvariant();
            artworkScope = (account, scope);
            return scope;
        }
    }

    // Recently shown covers stay in memory so scrolling back does not re-read and re-decode them.
    private readonly Dictionary<string, LinkedListNode<(string Key, string Value)>> recentArtwork = [];
    private readonly LinkedList<(string Key, string Value)> recentArtworkOrder = new();

    private readonly SemaphoreSlim downloadIndex = new(1, 1);

    private static readonly (string Quality, string Folder)[] PlaybackCacheTiers =
    [
        ("max", "playback"),
        ("normal", "playback-lower"),
        ("low", "playback-low"),
        ("high", "playback-high"),
    ];

    private readonly Dictionary<(string Server, string Profile, string Id), LocalPlaybackAttempt> localPlaybackAttempts = [];
    private string PlaybackLogKey => PreferenceKey(Server, User) + ":playback-log";

    private LocalPlaybackAttempt LocalAttempt(string id)
    {
        var key = (Server, User, id);
        if (localPlaybackAttempts.TryGetValue(key, out var attempt)) return attempt;
        if (localPlaybackAttempts.Count >= 64)
            localPlaybackAttempts.Remove(localPlaybackAttempts.MinBy(pair => pair.Value.Started).Key);
        return localPlaybackAttempts[key] = new(id, "", DateTimeOffset.UtcNow, []);
    }

    private readonly Dictionary<string, PlaybackDiagnosticQueue> playbackDiagnosticQueues = [];
    private string PlaybackDiagnosticKey => PlaybackLogKey + ":pending";

    private PlaybackDiagnosticQueue PlaybackDiagnosticsFor(string key)
    {
        if (playbackDiagnosticQueues.TryGetValue(key, out var queue)) return queue;
        PendingPlaybackDiagnostic[] pending = [];
        try
        {
            pending = JsonSerializer.Deserialize<PendingPlaybackDiagnostic[]>(Preferences.Default.Get(key, "[]")) ?? [];
        }
        catch (Exception error) when (error is JsonException or IOException or UnauthorizedAccessException or InvalidOperationException) { }
        return playbackDiagnosticQueues[key] = new(pending.TakeLast(128));
    }

    private static void PersistPlaybackDiagnostics(string key, PlaybackDiagnosticQueue queue)
    {
        try { Preferences.Default.Set(key, JsonSerializer.Serialize(queue.Pending)); }
        catch (Exception error) when (error is IOException or UnauthorizedAccessException or InvalidOperationException) { }
    }

    private long PlaybackCacheLimitBytes => (long)CacheLimitGb * 1024 * 1024 * 1024;

    private FamilyHubApi OnlineApi() => Connected && Api is not null ? Api : throw new InvalidOperationException("Connect to edit playlists or search.");
    private void EnsureCurrent(int version)
    { if (version != accountVersion) throw new OperationCanceledException("The server account changed."); }
    private sealed record RadioResponse(MusicPlaylist Playlist, AlbumRequestState? Request = null);
    private sealed record HomeRadioResponse(List<HomeRadioShortcut> Shortcuts);

    private sealed record ProfileImageResponse(ListenerProfile Profile);

    private sealed record ImportedPlaylist(MusicPlaylist Playlist);

    private string savedQueueIdentity = "";
    private readonly SemaphoreSlim playbackSaveGate = new(1, 1);
    private sealed record SavedPlayback(string ProfileId, PlaybackResume? Playback)
    {
        [JsonPropertyName("profile_id")] public string ProfileId { get; init; } = ProfileId;
    }

    private sealed record Connection(string Server, string User, string? ProfileName = null);
    private sealed record CachedPreferences(ListenerPreferences Value, bool Dirty);
    private sealed record Results
    {
        [JsonPropertyName("results")] public List<MusicTrack> Tracks { get; init; } = [];
        [JsonPropertyName("next_offset")] public int? NextOffset { get; init; }
        [JsonPropertyName("seed_genre")] public string SeedGenre { get; init; } = "";
        [JsonPropertyName("from_deezer")] public bool FromDeezer { get; init; }
    }
}
