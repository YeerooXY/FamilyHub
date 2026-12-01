using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using System.Text.Json.Serialization;
using FamilyHub.Client.Core;

namespace FamilyHub.App.Services;

public sealed partial class MusicSession
{
    public string StreamingQualityWifi { get; private set; } = "high";

    public string StreamingQualityMobile { get; private set; } = "high";

    public string DownloadQuality { get; private set; } = "max";

    public bool DataSaver { get; private set; }

    public int CacheLimitGb { get; private set; } = 3;

    public bool DownloadsWifiOnly { get; private set; } = true;

    public void SetCacheLimit(int gigabytes)
    {
        if (gigabytes is not (1 or 3 or 5 or 10)) throw new ArgumentOutOfRangeException(nameof(gigabytes));
        CacheLimitGb = gigabytes;
        Preferences.Default.Set(PreferenceKey(Server, User) + ":cache-gb", gigabytes.ToString());
        _ = PrunePlaybackCacheAsync(playbackCaches.Values.ToArray(), accountVersion);
        Changed?.Invoke();
    }

    public void SetDownloadsWifiOnly(bool value)
    {
        DownloadsWifiOnly = value;
        Preferences.Default.Set(PreferenceKey(Server, User) + ":downloads-wifi", value ? "true" : "false");
        if (value && !HomeConnection) CancelDownload();
        Changed?.Invoke();
    }

    public void SetDataSaver(bool enabled)
    {
        DataSaver = enabled;
        Preferences.Default.Set(PreferenceKey(Server, User) + ":data-saver", enabled ? "true" : "false");
        Changed?.Invoke();
    }

    internal void SetEvenSongVolume(bool enabled)
    {
        Preferences.Default.Set(EvenSongVolumeKey, enabled);
        EvenSongVolume = enabled;
    }

    public void SetStreamingQualityWifi(string quality)
    {
        if (!IsValidQuality(quality)) throw new ArgumentException("Choose Low, Normal, High or Max quality.");
        StreamingQualityWifi = quality;
        Preferences.Default.Set(PreferenceKey(Server, User) + ":quality-wifi", quality);
        Changed?.Invoke();
    }

    public void SetStreamingQualityMobile(string quality)
    {
        if (!IsValidQuality(quality)) throw new ArgumentException("Choose Low, Normal, High or Max quality.");
        StreamingQualityMobile = quality;
        Preferences.Default.Set(PreferenceKey(Server, User) + ":quality-mobile", quality);
        Changed?.Invoke();
    }

    public void SetDownloadQuality(string quality)
    {
        if (!IsValidQuality(quality)) throw new ArgumentException("Choose Low, Normal, High or Max quality.");
        DownloadQuality = quality;
        Preferences.Default.Set(PreferenceKey(Server, User) + ":quality-download", quality);
        Changed?.Invoke();
    }

    private static string ProfilesKey(string server) => "familyhub:profiles:" +
        Convert.ToHexString(SHA256.HashData(Encoding.UTF8.GetBytes(server)));

    private static List<ListenerProfile> ReadProfiles(string server) =>
        JsonSerializer.Deserialize<List<ListenerProfile>>(Preferences.Default.Get(ProfilesKey(server), "[]")) ?? [];

    private static void StoreProfiles(string server, List<ListenerProfile> profiles) =>
        Preferences.Default.Set(ProfilesKey(server), JsonSerializer.Serialize(profiles));

    public bool PreferencesPending => ReadPreferences().Dirty;

    private CachedPreferences ReadPreferences() => JsonSerializer.Deserialize<CachedPreferences>(
        Preferences.Default.Get(PreferenceKey(Server, User), "null")) ?? new(new(), false);

    private void StorePreferences(ListenerPreferences value, bool dirty) => Preferences.Default.Set(
        PreferenceKey(Server, User), JsonSerializer.Serialize(new CachedPreferences(value, dirty)));

    public async Task CreateProfileAsync(string name)
    {
        await connectionLock.WaitAsync();
        try
        {
            if (Api is null) throw new InvalidOperationException("Connect to your server first.");
            using var timeout = new CancellationTokenSource(TimeSpan.FromSeconds(15));
            var profile = await Api.CreateProfileAsync(name.Trim(), timeout.Token);
            Profiles.Add(profile); StoreProfiles(Server, Profiles); Changed?.Invoke();
        }
        finally { connectionLock.Release(); }
    }

    public async Task RenameProfileAsync(string name)
    {
        await connectionLock.WaitAsync();
        try
        {
            if (!Connected || Api is not { } api) throw new InvalidOperationException("Connect to change your display name.");
            var version = accountVersion;
            using var timeout = new CancellationTokenSource(TimeSpan.FromSeconds(15));
            var profile = await api.RenameProfileAsync(name, timeout.Token);
            EnsureCurrent(version);
            ApplyProfileUpdate(profile);
        }
        finally { connectionLock.Release(); }
    }

    public async Task SavePreferencesAsync(double volume, bool shuffle, bool? autoDj = null, string? repeatMode = null, int? crossfadeSeconds = null, string? volumeLevel = null, bool? listeningHistoryPaused = null)
    {
        if (!double.IsFinite(volume) || volume is < 0 or > 1) throw new ArgumentException("Volume must be between zero and one.");
        if (volumeLevel is not (null or "loud" or "normal" or "quiet")) throw new ArgumentException("Choose Loud, Normal or Quiet volume level.");
        await connectionLock.WaitAsync();
        try
        {
            if (string.IsNullOrEmpty(User)) return;
            if (listeningHistoryPaused is { } paused && paused != PlaybackPreferences.ListeningHistoryPaused)
            {
                Preferences.Default.Set(HistoryKey + ":generation", Guid.NewGuid().ToString());
                listeningJournal?.InvalidateBaseline();
            }
            PlaybackPreferences = PlaybackPreferences with { ListeningHistoryPaused = listeningHistoryPaused ?? PlaybackPreferences.ListeningHistoryPaused, Volume = volume, Shuffle = shuffle, AutoDj = autoDj ?? PlaybackPreferences.AutoDj, RepeatMode = repeatMode ?? PlaybackPreferences.RepeatMode, CrossfadeSeconds = crossfadeSeconds ?? PlaybackPreferences.CrossfadeSeconds, VolumeLevel = volumeLevel ?? PlaybackPreferences.VolumeLevel };
            StorePreferences(PlaybackPreferences, true); Changed?.Invoke();
            if (!Connected || Api is null) return;
            try
            {
                using var timeout = new CancellationTokenSource(TimeSpan.FromSeconds(10));
                PlaybackPreferences = await Api.SavePreferencesAsync(PlaybackPreferences, timeout.Token);
                StorePreferences(PlaybackPreferences, false);
            }
            catch (FamilyHubApiException error) when (error.RequiresSignIn)
            { OfflineError(error); }
            catch (Exception error) when (error is HttpRequestException or IOException or FamilyHubApiException or OperationCanceledException)
            { SetMessage("Preferences saved on this device. They will sync when the server reconnects."); }
        }
        finally { connectionLock.Release(); }
    }

    public async Task SaveSpotifyStatusAsync(bool subscribed)
    {
        var api = OnlineApi();
        var version = accountVersion;
        var preferences = await api.SaveSpotifyStatusAsync(subscribed);
        EnsureCurrent(version);
        PlaybackPreferences = preferences; StorePreferences(preferences, false); Changed?.Invoke();
    }

    public async Task SetProfileImageAsync(string dataUri)
    {
        await connectionLock.WaitAsync();
        try
        {
            var version = accountVersion;
            using var timeout = new CancellationTokenSource(TimeSpan.FromSeconds(15));
            var result = await OnlineApi().RequestJsonAsync<ProfileImageResponse>(HttpMethod.Post,
                "/api/profile/image", new { image = dataUri }, timeout.Token);
            EnsureCurrent(version);
            ApplyProfileUpdate(result.Profile);
        }
        finally { connectionLock.Release(); }
    }

    private void ApplyProfileUpdate(ListenerProfile profile)
    {
        if (profile is null || profile.Id != User || string.IsNullOrWhiteSpace(profile.Name))
            throw new InvalidDataException("The server returned an invalid profile.");
        var index = Profiles.FindIndex(p => p.Id == User);
        if (index >= 0) Profiles[index] = profile with { RequiresPassword = Profiles[index].RequiresPassword };
        else Profiles.Add(profile);
        ProfileName = profile.Name;
        StoreProfiles(Server, Profiles);
        PersistConnection();
        Changed?.Invoke();
    }
}
