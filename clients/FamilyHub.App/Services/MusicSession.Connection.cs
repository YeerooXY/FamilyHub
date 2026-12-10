using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using System.Text.Json.Serialization;
using FamilyHub.Client.Core;

namespace FamilyHub.App.Services;

public sealed partial class MusicSession
{
    public async Task InitializeAsync()
    {
        if (Ready) return;
        try
        {
            var config = JsonSerializer.Deserialize<Connection>(Preferences.Default.Get(ConfigurationKey, "null"));
            if (config is not null)
            {
                if (string.IsNullOrEmpty(config.User))
                {
                    Server = FamilyHubApi.NormalizeOrigin(new Uri(config.Server)).AbsoluteUri;
                    Api = createApi(new Uri(Server)); NeedsProfileSelection = true;
                }
                else
                {
                    Configure(config.Server, config.User);
                    try { profilePassword = await SecureStorage.Default.GetAsync(ProfileSignInKey); }
                    catch (Exception) { ForgetProfileSignIn(); }
                    ProfileName = config.ProfileName ?? config.User;
                    PlaybackPreferences = ReadPreferences().Value;
                    Library = await Offline!.GetLibraryAsync();
                    Playlists = await Offline.GetPlaylistsAsync();
                    await ReadDownloadsAsync();
                }
                Profiles = ReadProfiles(Server);
            }
        }
        catch { SetMessage("Could not read the saved connection. Enter your server again.", "error"); }
        Ready = true;
        Changed?.Invoke();
        // The startup screen waits for this first attempt to settle, so a failed reconnect cannot flash a notice over the app.
        if (Api is not null) FirstConnection = ReconnectAsync(background: true).ContinueWith(_ => { }, TaskScheduler.Default);
    }

    public Task FirstConnection { get; private set; } = Task.CompletedTask;

    private void Configure(string server, string user, FamilyHubApi? authenticatedApi = null, OfflineLibrary? offline = null)
    {
        var origin = FamilyHubApi.NormalizeOrigin(new Uri(server));
        if (string.IsNullOrWhiteSpace(user) || user.Length > 64) throw new ArgumentException("Choose a profile.");
        var sameAccount = Server == origin.AbsoluteUri && User == user;
        if (Api is not null) Api.ScreenCache = null;
        Api?.Dispose();
        Api = authenticatedApi ?? createApi(origin);
        Api.ServerRequestFailed += OnServerRequestFailed;
        Server = origin.AbsoluteUri;
        User = user;
        listeningJournal?.Flush();
        Offline = offline ?? new OfflineLibrary(Path.Combine(FileSystem.AppDataDirectory, "downloads"), origin, user);
        if (!screenCaches.TryGetValue(Offline.RootDirectory, out var screenCache))
        {
            if (screenCaches.Count == 4) screenCaches.Remove(screenCaches.Keys.First());
            screenCaches.Add(Offline.RootDirectory, screenCache = new(Offline.RootDirectory));
        }
        Api.ScreenCache = screenCache;
        if (!sameAccount || listeningJournal is null) listeningJournal = new ListeningJournal(Offline.RootDirectory);
        #if IOS
        DownloadStorage.Configure(Offline.RootDirectory);
#endif
        accountVersion++; pendingActivity = null; compactQueue = true; sentQueueIds = null; observedQueue = null; TopListenerId = null; topListenerChecked = default;
        if (!sameAccount)
        {
            lastServerAnswer = reconnectUntil = null; restartAnnounced = false;
            PlaybackActivation = 0; activationWatermark = 0; controlsSeen.Clear();
            lock (handovers) handovers.Clear();
            playbackEpoch = null; localPlaybackEpoch = null; pendingAcks.Clear(); queueIds = []; activityQueueIndex = -1; queueRevision = 0; queueModes = default;
            playbackCaches.Clear();
            cachedEditions.Clear();
            playbackRecords.Clear();
            Volatile.Write(ref cachedHashes, []);
            Volatile.Write(ref cachedTracks, []);
            Interlocked.Exchange(ref cachedBytes, 0);
            PinPlayback(null); PinPreparingPlayback(null);
            PinUpcomingPlayback(null); PinPreparingNextPlayback(null);
        }
        Connected = false;
        var prefPrefix = PreferenceKey(Server, User);
        DataSaver = Preferences.Default.Get(prefPrefix + ":data-saver", "false") == "true";
        if (Preferences.Default.ContainsKey(prefPrefix + ":quality-wifi"))
        {
            var wifi = Preferences.Default.Get(prefPrefix + ":quality-wifi", "high");
            var mobile = Preferences.Default.Get(prefPrefix + ":quality-mobile", "high");
            var download = Preferences.Default.Get(prefPrefix + ":quality-download", "max");
            StreamingQualityWifi = IsValidQuality(wifi) ? wifi : "high";
            StreamingQualityMobile = IsValidQuality(mobile) ? mobile : "high";
            DownloadQuality = IsValidQuality(download) ? download : "max";
        }
        else
        {
            var oldQuality = Preferences.Default.Get(prefPrefix + ":quality", "max");
            if (oldQuality == "lower")
            {
                StreamingQualityWifi = "normal";
                StreamingQualityMobile = "normal";
                DownloadQuality = "max";
            }
            else
            {
                StreamingQualityWifi = Preferences.Default.ContainsKey(prefPrefix + ":quality") && oldQuality == "max" ? "max" : "high";
                StreamingQualityMobile = "high";
                DownloadQuality = "max";
            }
            Preferences.Default.Set(prefPrefix + ":quality-wifi", StreamingQualityWifi);
            Preferences.Default.Set(prefPrefix + ":quality-mobile", StreamingQualityMobile);
            Preferences.Default.Set(prefPrefix + ":quality-download", DownloadQuality);
        }
        CacheLimitGb = int.TryParse(Preferences.Default.Get(prefPrefix + ":cache-gb", "3"), out var limit)
            && limit is 1 or 3 or 5 or 10 ? limit : 3;
        DownloadsWifiOnly = Preferences.Default.Get(prefPrefix + ":downloads-wifi", "true") != "false";
        EnsurePlaybackCaches();
        var cacheVersion = accountVersion;
        var caches = playbackCaches.Values.ToArray();
        _ = Task.Run(() => ReadPlaybackAvailabilityAsync(cacheVersion, caches));
    }

    private void PersistConnection() => Preferences.Default.Set(ConfigurationKey,
        JsonSerializer.Serialize(new Connection(Server, User, ProfileName)));

    public async Task ConnectServerAsync(string server, Func<Task>? beforeSwitch = null)
    {
        await connectionLock.WaitAsync();
        FamilyHubApi? candidate = null;
        try
        {
            RequireIdleDownload();
            candidate = createApi(FamilyHubApi.NormalizeOrigin(new Uri(server.Trim())));
            using var timeout = new CancellationTokenSource(TimeSpan.FromSeconds(15));
            ProfileConnection connection;
            ProfileSelection? selection = null;
            try
            {
                connection = await candidate.ConnectAsync(timeout.Token);
                if (candidate.ServerOrigin.AbsoluteUri == Server && !string.IsNullOrEmpty(User)
                    && connection.Profiles.Any(p => p.Id == User && (!p.RequiresPassword || !p.NeedsPasswordSetup && profilePassword is not null)))
                    selection = await candidate.SelectProfileAsync(User, timeout.Token, password: profilePassword);
            }
            catch (HttpRequestException error) when (error.HttpRequestError == HttpRequestError.SecureConnectionError)
            {
                throw new InvalidOperationException("Could not establish a secure connection. Check the server address and certificate.", error);
            }
            catch (HttpRequestException error)
            {
                throw new InvalidOperationException("Could not reach your server. Check the address and your connection, then try again.", error);
            }
            if (beforeSwitch is not null) await beforeSwitch();
            StoreProfiles(candidate.ServerOrigin.AbsoluteUri, connection.Profiles);
            if (selection is not null)
            {
                await ApplySelectionAsync(candidate, selection, connection.Profiles);
                candidate = null;
                await RefreshAsync();
                return;
            }
            ForgetProfileSignIn();
            Api?.Dispose(); Api = candidate; candidate = null;
            Server = Api.ServerOrigin.AbsoluteUri;
            ClearProfile(); Profiles = connection.Profiles;
            PersistConnection(); SetMessage("Choose who's listening.");
        }
        finally { if (!ReferenceEquals(Api, candidate)) candidate?.Dispose(); connectionLock.Release(); }
    }

    private void RequireIdleDownload()
    { if (downloadCancellation is not null) throw new InvalidOperationException("Pause the download before changing profiles or servers."); }

    private void ClearProfile()
    {
        profilePassword = null;
        lastServerAnswer = reconnectUntil = null; restartAnnounced = false;
        accountVersion++; TopListenerId = null; topListenerChecked = default;
        playbackCaches.Clear();
        PinPlayback(null); PinPreparingPlayback(null);
        MoviesEnabled = false;
        ServerHealthAdmin = false;
        if (Api is not null) Api.ScreenCache = null;
        User = ""; ProfileName = ""; Offline = null; Connected = false;
        Library = []; Playlists = []; Downloads = []; DownloadedBytes = 0;
        DownloadFailure = null;
        PlaybackPreferences = new(); NeedsProfileSelection = true;
    }

    public async Task SelectProfileAsync(string id, string? password = null, bool createPassword = false)
    {
        await connectionLock.WaitAsync();
        FamilyHubApi? candidate = null;
        try
        {
            RequireIdleDownload();
            if (string.IsNullOrEmpty(Server)) throw new InvalidOperationException("Connect to your server first.");
            var server = Server;
            var version = accountVersion;
            candidate = createApi(new Uri(server));
            using var timeout = new CancellationTokenSource(TimeSpan.FromSeconds(15));
            ProfileConnection connection;
            ProfileSelection selection;
            try
            {
                connection = await candidate.ConnectAsync(timeout.Token);
                Profiles = connection.Profiles;
                StoreProfiles(server, Profiles);
                if (!Profiles.Any(profile => profile.Id == id))
                    throw new InvalidOperationException("This profile is no longer available. Choose another profile.");
                selection = await candidate.SelectProfileAsync(id, timeout.Token, password: password, createPassword: createPassword);
            }
            catch (Exception error) when (error is HttpRequestException { StatusCode: null } or OperationCanceledException)
            {
                RequireIdleDownload(); EnsureCurrent(version);
                if (Server != server) throw new OperationCanceledException("The server changed.");
                var profile = ReadProfiles(server).FirstOrDefault(profile => profile.Id == id)
                    ?? throw new InvalidOperationException("This profile is not available offline. Reconnect to your server first.");
                if (profile.RequiresPassword) throw new InvalidOperationException("Connect to your server to sign in to this profile.");
                var offline = new OfflineLibrary(Path.Combine(FileSystem.AppDataDirectory, "downloads"), candidate.ServerOrigin, id);
                var library = await offline.GetLibraryAsync();
                var playlists = await offline.GetPlaylistsAsync();
                RequireIdleDownload(); EnsureCurrent(version);
                Configure(server, id, candidate, offline); candidate = null;
                profilePassword = null;
                ProfileName = profile.Name; NeedsProfileSelection = false;
                Profiles = ReadProfiles(server); Library = library; Playlists = playlists;
                PlaybackPreferences = ReadPreferences().Value;
                PersistConnection(); await ReadDownloadsAsync();
                SetMessage("Server unavailable. Downloaded songs are available offline.", "warning");
                return;
            }
            var selectedIndex = connection.Profiles.FindIndex(p => p.Id == id);
            var selected = connection.Profiles[selectedIndex];
            if (createPassword) connection.Profiles[selectedIndex] = selected with { NeedsPasswordSetup = false };
            if (User != id) ForgetProfileSignIn();
            await ApplySelectionAsync(candidate, selection, connection.Profiles);
            candidate = null;
            profilePassword = selected.RequiresPassword ? password : null;
            var saved = true;
            if (profilePassword is { } credential)
            {
                try { await SecureStorage.Default.SetAsync(ProfileSignInKey, credential); }
                catch (Exception) { saved = false; }
            }
            await RefreshAsync();
            if (!saved) SetMessage("This device could not save your sign-in. Enter your password next time you open the app.", "warning");
        }
        finally { if (!ReferenceEquals(Api, candidate)) candidate?.Dispose(); connectionLock.Release(); }
    }

    private async Task ApplySelectionAsync(FamilyHubApi candidate, ProfileSelection selection, List<ListenerProfile> profiles)
    {
        var offline = new OfflineLibrary(Path.Combine(FileSystem.AppDataDirectory, "downloads"), candidate.ServerOrigin, selection.Profile.Id);
        var library = await offline.GetLibraryAsync();
        var playlists = await offline.GetPlaylistsAsync();
        Configure(candidate.ServerOrigin.AbsoluteUri, selection.Profile.Id, candidate, offline);
        MoviesEnabled = selection.MoviesEnabled;
        ServerHealthAdmin = selection.ServerHealthAdmin;
        ProfileName = selection.Profile.Name; Profiles = profiles; NeedsProfileSelection = false;
        StoreProfiles(Server, profiles);
        Library = library; Playlists = playlists; ServerAnswered(); UpdateMessage("", "info");
        PersistConnection();
#if ANDROID || WINDOWS
        ReportPreviousExit();
#endif
        var cached = ReadPreferences();
        PlaybackPreferences = cached.Dirty ? cached.Value : selection.Preferences;
        StorePreferences(PlaybackPreferences, cached.Dirty);
        await ReadDownloadsAsync();
        if (cached.Dirty)
        {
            try
            {
                using var timeout = new CancellationTokenSource(TimeSpan.FromSeconds(10));
                PlaybackPreferences = await candidate.SavePreferencesAsync(cached.Value, timeout.Token, background: true);
                StorePreferences(PlaybackPreferences, false);
            }
            catch (Exception error) when (error is HttpRequestException or IOException or FamilyHubApiException or OperationCanceledException)
            { SetMessage("Preferences saved on this device. They will sync when the server reconnects."); }
        }
        Changed?.Invoke();
    }

    public async Task SwitchProfileAsync()
    {
        await connectionLock.WaitAsync();
        try
        {
            RequireIdleDownload();
            ForgetProfileSignIn();
            ClearProfile(); PersistConnection();
            Api?.Dispose(); Api = string.IsNullOrEmpty(Server) ? null : createApi(new Uri(Server));
            Changed?.Invoke();
        }
        finally { connectionLock.Release(); }
        await ReconnectAsync();
    }

    public async Task ReconnectAsync(bool background = false)
    {
        await connectionLock.WaitAsync();
        FamilyHubApi? candidate = null;
        try
        {
            if (string.IsNullOrEmpty(Server)) return;
            RequireIdleDownload();
            candidate = createApi(new Uri(Server));
            using var timeout = new CancellationTokenSource(reconnectUntil is { } deadline
                ? TimeSpan.FromMilliseconds(Math.Clamp(deadline - Environment.TickCount64, 1, 3000))
                : TimeSpan.FromSeconds(15));
            var connection = await candidate.ConnectAsync(timeout.Token, background);
            StoreProfiles(Server, connection.Profiles);
            var profile = connection.Profiles.FirstOrDefault(p => p.Id == User);
            if (profile is null || profile.RequiresPassword && (profile.NeedsPasswordSetup || profilePassword is null))
            {
                Api?.Dispose(); Api = candidate; candidate = null;
                ForgetProfileSignIn();
                ClearProfile(); Profiles = connection.Profiles; PersistConnection();
                SetMessage("Choose who's listening."); return;
            }
            var selection = await candidate.SelectProfileAsync(User, timeout.Token, background, profilePassword);
            await ApplySelectionAsync(candidate, selection, connection.Profiles);
            candidate = null;
            await RefreshAsync(background);
        }
        catch (FamilyHubApiException error) when (error.StatusCode is 401 or 403)
        {
            var profiles = ReadProfiles(Server);
            ForgetProfileSignIn();
            ClearProfile(); Profiles = profiles; PersistConnection();
            SetMessage("Sign in again to use this profile.", "warning");
        }
        catch (Exception error) { OfflineError(error); }
        finally { if (!ReferenceEquals(Api, candidate)) candidate?.Dispose(); connectionLock.Release(); }
    }

    /// <summary>Signs back in to the chosen profile when the app is not connected, for retry buttons outside Music.
    /// A screen's own retry only repeats its request, which kept failing after the app had opened offline (Wordle, Dec 2026).</summary>
    public async Task<bool> RestoreConnectionAsync(bool force = false)
    {
        if (Api is null || string.IsNullOrEmpty(User) || NeedsProfileSelection || Connected && !force) return Connected;
        try { await ReconnectAsync(); }
        catch (Exception) { /* ReconnectAsync reports the failure; the caller's notice stays up. */ }
        return Connected;
    }

    public async Task RefreshLibraryAutomaticallyAsync(bool delayFirstRetry = false)
    {
        if (string.IsNullOrEmpty(User) || (DownloadingId is not null && !ReconnectingToServer) || retryingQuietly) return;
        var account = (Server, User);
        retryingQuietly = true;
        try
        {
            var reconnectAttempts = 0;
            if (delayFirstRetry) await Task.Delay(2500);
            for (var attempt = 0; ; attempt++)
            {
                if (account != (Server, User) || (delayFirstRetry && Connected && !ReconnectingToServer)) return;
                if (reconnectUntil is { } deadline && deadline <= Environment.TickCount64)
                {
                    reconnectUntil = null;
                    SetMessage("Server unavailable. Downloaded songs are available offline.", "warning");
                    return;
                }
                if (!ReconnectingToServer && attempt >= quietRetries.Length) retryingQuietly = false;
                if (!Connected) await ReconnectAsync(background: true);
                else if (await connectionLock.WaitAsync(0))
                {
                    try { await RefreshAsync(background: true); }
                    finally { connectionLock.Release(); }
                }
                else return;
                if (Connected || account != (Server, User)) return;
                if (reconnectUntil is { } until)
                {
                    var remaining = Math.Max(0, until - Environment.TickCount64);
                    await Task.Delay((int)Math.Min(remaining, 2500 << Math.Min(reconnectAttempts++, 2)));
                }
                // The delay list can run out while a reconnect was in progress (2 Dec 2026: IndexOutOfRangeException closed the app on the TV box).
                else if (retryingQuietly && attempt < quietRetries.Length) await Task.Delay(quietRetries[attempt]);
                else return;
            }
        }
        finally { retryingQuietly = false; }
    }

    private void OfflineError(Exception error)
    {
        Connected = false;
        if (retryingQuietly && (TryBeginReconnect(error) || error is not FamilyHubApiException { RequiresSignIn: true }))
        { Changed?.Invoke(); return; }
        SetMessage(error is FamilyHubApiException { RequiresSignIn: true }
            ? "Reconnect to your server. Downloaded songs are available offline."
            : "Server unavailable. Downloaded songs are available offline.", "warning");
    }

    private bool TryBeginReconnect(Exception error)
    {
        if (ReconnectingToServer) return true;
        var now = Environment.TickCount64;
        if (!restartAnnounced && !(lastServerAnswer is { } last && now - last <= 60_000)) return false;
        if (error is not (HttpRequestException or OperationCanceledException or FamilyHubApiException { StatusCode: >= 500 })
            && !(restartAnnounced && error is FamilyHubApiException { RequiresSignIn: true })) return false;
        restartAnnounced = false;
        reconnectUntil = now + 60_000;
        return true;
    }

    private void OnServerRequestFailed(FamilyHubApi api, Exception error) =>
        Microsoft.Maui.ApplicationModel.MainThread.BeginInvokeOnMainThread(() => HandleServerFailure(api, error));

    private void HandleServerFailure(FamilyHubApi api, Exception error)
    {
        if (!ReferenceEquals(api, Api) || !Connected || !TryBeginReconnect(error)) return;
        Connected = false;
        Changed?.Invoke();
        _ = RefreshLibraryAutomaticallyAsync(delayFirstRetry: true);
    }

    private void ServerAnswered()
    {
        var recovered = ReconnectingToServer;
        lastServerAnswer = Environment.TickCount64;
        Connected = true;
        reconnectUntil = null;
        FlushPlaybackDiagnostics();
        if (recovered) Changed?.Invoke();
    }
}
