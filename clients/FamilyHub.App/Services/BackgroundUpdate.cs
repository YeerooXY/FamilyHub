using FamilyHub.Client.Core;

namespace FamilyHub.App.Services;

/// <summary>
/// Downloads a newer release in the background so installing it takes one tap (Android) or happens when the app closes (Windows).
/// It waits while music plays, stays off metered connections, and tries again later after a failure.
/// </summary>
public static class BackgroundUpdate
{
    private const string Key = "familyhub.auto-update";
    private static readonly TimeSpan RetryAfterFailure = TimeSpan.FromMinutes(30);
    private static int running;
    private static DateTime lastFailure = DateTime.MinValue;

    /// <summary>Windows and Android can prepare updates. iPhone installs go through SideStore.</summary>
    public static bool Supported => AppUpdater.Platform is "windows-x64" or "android";

    /// <summary>The person's choice, on by default.</summary>
    public static bool Preference
    {
        get => Preferences.Default.Get(Key, true);
        set => Preferences.Default.Set(Key, value);
    }

    public static bool Enabled => Supported && Preference && Environment.GetEnvironmentVariable("FAMILYHUB_NO_AUTO_UPDATE") is null;

    public static bool IsReady(AppRelease? release) => release is not null && Supported && AppUpdater.IsPrepared(release);

    /// <summary>Prepares the release when allowed. Returns true only when it became ready during this call.</summary>
    public static async Task<bool> PrepareAsync(FamilyHubApi? api, PublicAppReleases publicReleases, AppRelease release, bool playing)
    {
        if (!Enabled || playing || IsReady(release) || DateTime.UtcNow - lastFailure < RetryAfterFailure || !Unmetered()) return false;
        if (Interlocked.Exchange(ref running, 1) == 1) return false;
        try { return await AppUpdater.PrepareAsync(api, publicReleases, release); }
        catch (Exception error) when (error is FamilyHubApiException or HttpRequestException or OperationCanceledException
            or InvalidDataException or InvalidOperationException or IOException or UnauthorizedAccessException or System.Text.Json.JsonException)
        {
            lastFailure = DateTime.UtcNow;
            return false;
        }
        finally { Interlocked.Exchange(ref running, 0); }
    }

    // Phones: only on an unmetered Wi-Fi connection. Windows: any connection that is not set as metered.
    internal static bool Unmetered()
    {
        try
        {
#if WINDOWS
            var cost = global::Windows.Networking.Connectivity.NetworkInformation.GetInternetConnectionProfile()?.GetConnectionCost();
            return cost is null || cost.NetworkCostType is global::Windows.Networking.Connectivity.NetworkCostType.Unrestricted
                or global::Windows.Networking.Connectivity.NetworkCostType.Unknown;
#elif ANDROID
            var manager = Android.App.Application.Context.GetSystemService(Android.Content.Context.ConnectivityService) as Android.Net.ConnectivityManager;
            return manager is not null && !manager.IsActiveNetworkMetered
                && Connectivity.Current.ConnectionProfiles.Contains(ConnectionProfile.WiFi);
#else
            return false;
#endif
        }
        catch (Exception) { return false; }   // an unreadable network state counts as "not now"
    }
}
