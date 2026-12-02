using System.Diagnostics;
using System.IO.Compression;
using System.Reflection;
using FamilyHub.Client.Core;

namespace FamilyHub.App.Services;

public static class AppUpdater
{
    public static string CurrentVersion => typeof(App).Assembly.GetName().Version!.ToString(3);
    public static string CurrentBuild { get; } = typeof(App).Assembly.GetCustomAttributes<AssemblyMetadataAttribute>()
        .First(metadata => metadata.Key == "FamilyHubBuild").Value!;
    public const string ReleaseHistoryUrl = PublicAppReleases.HistoryUrl;
    public static string? Platform => DeviceInfo.Platform == DevicePlatform.WinUI ? "windows-x64"
        : DeviceInfo.Platform == DevicePlatform.Android ? "android"
        : DeviceInfo.Platform == DevicePlatform.iOS ? "ios" : null;
    public static string PlatformDisplay => Platform switch
    {
        "windows-x64" => "Windows (x64)",
        "android" => "Android",
        "ios" => "iOS",
        _ => DeviceInfo.Platform.ToString()
    };
    // iPhone builds are installed and re-signed by SideStore; the app only opens it.
    public static bool UpdatesInSideStore => Platform == "ios";
    public const string ShortcutName = "Update FamilyHub";
    private const string OneTapKey = "familyhub.ios-one-tap-update";
    // True once the person has built the "Update FamilyHub" Shortcut (docs/IOS_PRIVATE_INSTALL.md).
    // iOS cannot tell whether a Shortcut exists, so this is the person's own confirmation.
    public static bool OneTapUpdate
    {
        get => Preferences.Default.Get(OneTapKey, false);
        set => Preferences.Default.Set(OneTapKey, value);
    }

    public static async Task<AppRelease?> CheckAsync(FamilyHubApi? api, PublicAppReleases publicReleases)
    {
        var platform = Platform ?? throw new InvalidOperationException("Updates are unavailable on this platform.");
        using var publicTimeout = new CancellationTokenSource(TimeSpan.FromSeconds(8));
        var published = await publicReleases.CheckAsync(platform, publicTimeout.Token);
        if (api is null || published is null || platform != "windows-x64") return published;
        try
        {
            using var timeout = new CancellationTokenSource(TimeSpan.FromSeconds(8));
            var release = await api.GetAppReleaseAsync(platform, timeout.Token);
            if (PublicAppReleases.MatchesMirror(published, release, platform)) return release;
        }
        catch (Exception error) when (error is FamilyHubApiException or HttpRequestException or OperationCanceledException or InvalidDataException or System.Text.Json.JsonException) { }
        return published;
    }

    public static int CompareToInstalled(AppRelease release) => Version.Parse(release.Version).CompareTo(Version.Parse(CurrentVersion));

    /// <summary>True when this release is already downloaded, verified and unpacked, so installing it needs no download.</summary>
    public static bool IsPrepared(AppRelease release)
    {
#if WINDOWS
        return WindowsPrepared(release.Version);
#elif ANDROID
        return File.Exists(AndroidPackage(release.Version));
#else
        return false;
#endif
    }

    /// <summary>Downloads and verifies the update in the background without installing it. Returns true when it is ready.</summary>
    public static async Task<bool> PrepareAsync(FamilyHubApi? api, PublicAppReleases publicReleases, AppRelease release)
    {
        var platform = Platform;
        if (platform is null || platform == "ios") return false;
        using var metadataTimeout = new CancellationTokenSource(TimeSpan.FromSeconds(12));
        await publicReleases.RequireInstallableAsync(release, platform, Version.Parse(CurrentVersion), metadataTimeout.Token);
        RemoveStalePrepared(release.Version);
#if WINDOWS
        if (WindowsPrepared(release.Version)) return true;
        var stage = await StageWindowsAsync(api, publicReleases, release, platform, _ => { });
        var ready = ReadyDirectory(release.Version);
        try
        {
            if (Directory.Exists(ready)) Directory.Delete(ready, true);
            Directory.Move(stage, ready);
            File.WriteAllText(Path.Combine(ready, "ready.json"), "{\"version\":\"" + release.Version + "\"}");
            return true;
        }
        catch { if (Directory.Exists(stage)) Directory.Delete(stage, true); throw; }
#elif ANDROID
        var target = AndroidPackage(release.Version);
        if (File.Exists(target)) return true;
        Directory.CreateDirectory(Path.GetDirectoryName(target)!);
        var partial = target + ".partial";
        try
        {
            using var timeout = new CancellationTokenSource(TimeSpan.FromMinutes(15));
            using var response = await publicReleases.OpenDownloadAsync(release, platform, timeout.Token);
            await using (var output = File.Create(partial))
                await PublicAppReleases.WriteVerifiedPackageAsync(response, output, release, _ => { }, timeout.Token);
            File.Move(partial, target);
            return true;
        }
        catch { File.Delete(partial); throw; }
#else
        return false;
#endif
    }

    /// <summary>Removes downloads of releases other than the one to keep.</summary>
    public static void RemoveStalePrepared(string keepVersion)
    {
        try
        {
#if WINDOWS
            if (!Directory.Exists(UpdatesRoot)) return;
            foreach (var directory in Directory.EnumerateDirectories(UpdatesRoot, "ready-*"))
            {
                var version = Path.GetFileName(directory)["ready-".Length..];
                if (version != keepVersion) Directory.Delete(directory, true);
            }
#elif ANDROID
            var folder = Path.Combine(FileSystem.CacheDirectory, "app-updates");
            if (!Directory.Exists(folder)) return;
            foreach (var file in Directory.EnumerateFiles(folder, "FamilyHub-ready-*"))
                if (Path.GetFileName(file) != $"FamilyHub-ready-{keepVersion}.apk") File.Delete(file);
#endif
        }
        catch (Exception error) when (error is IOException or UnauthorizedAccessException) { }
    }
#if WINDOWS
    private static string UpdatesRoot => Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "FamilyHub", "AppUpdates");
    private static string ReadyDirectory(string version) => Path.Combine(UpdatesRoot, "ready-" + version);
    private static bool WindowsPrepared(string version) =>
        File.Exists(Path.Combine(ReadyDirectory(version), "ready.json")) &&
        File.Exists(Path.Combine(ReadyDirectory(version), "extracted", "FamilyHub-Music", "FamilyHub.App.exe"));

    /// <summary>When the app closes, installs an update that was downloaded in the background. It does not reopen the app.</summary>
    public static void ApplyPreparedOnClose()
    {
        try
        {
            if (!BackgroundUpdate.Enabled || !Directory.Exists(UpdatesRoot)) return;
            var installed = Version.Parse(CurrentVersion);
            var newest = Directory.EnumerateDirectories(UpdatesRoot, "ready-*")
                .Select(directory => (directory, version: Version.TryParse(Path.GetFileName(directory)["ready-".Length..], out var parsed) ? parsed : null))
                .Where(entry => entry.version is not null && entry.version > installed && WindowsPrepared(entry.version.ToString(3)))
                .OrderByDescending(entry => entry.version).FirstOrDefault();
            if (newest.directory is not null) StartApply(newest.directory, restart: false);
        }
        catch (Exception error) when (error is IOException or UnauthorizedAccessException or InvalidOperationException or System.ComponentModel.Win32Exception) { }
    }

    private static async Task<string> StageWindowsAsync(FamilyHubApi? api, PublicAppReleases publicReleases, AppRelease release, string platform, Action<int> progress)
    {
        var fromGitHub = PublicAppReleases.IsPublic(release, platform);
        var install = AppContext.BaseDirectory;
        var probe = Path.Combine(install, ".update-write-test-" + Guid.NewGuid().ToString("N"));
        try { File.WriteAllText(probe, ""); File.Delete(probe); }
        catch (UnauthorizedAccessException) { throw new InvalidOperationException("Move FamilyHub to a folder you can write to, then try the update again."); }
        var stage = Path.Combine(UpdatesRoot, Guid.NewGuid().ToString("N"));
        Directory.CreateDirectory(stage);
        try
        {
            using var timeout = new CancellationTokenSource(TimeSpan.FromMinutes(15));
            using var response = fromGitHub
                ? await publicReleases.OpenDownloadAsync(release, platform, timeout.Token)
                : await (api ?? throw new InvalidOperationException("Connect to your FamilyHub server or open Release history."))
                    .OpenAppUpdateAsync(release, timeout.Token);
            var archive = Path.Combine(stage, "update.zip");
            await using (var output = File.Create(archive))
                await PublicAppReleases.WriteVerifiedPackageAsync(response, output, release, progress, timeout.Token);
            var extracted = Path.Combine(stage, "extracted");
            using (var zip = ZipFile.OpenRead(archive))
            {
                if (zip.Entries.Count > 3000 || zip.Entries.Sum(e => e.Length) > 1L << 30 ||
                    zip.Entries.Any(e => !e.FullName.StartsWith("FamilyHub-Music/", StringComparison.Ordinal) ||
                        e.FullName.Contains('\\') || e.FullName.Split('/').Any(p => p is "." or "..") ||
                        ((e.ExternalAttributes >> 16) & 0xF000) == 0xA000))
                    throw new InvalidDataException("The update archive contains unsupported files.");
                zip.ExtractToDirectory(extracted);
            }
            var payload = Path.Combine(extracted, "FamilyHub-Music");
            if (!File.Exists(Path.Combine(payload, "FamilyHub.App.exe")))
                throw new InvalidDataException("The update archive is missing the application.");
            File.Delete(archive);
            // Use the script that ships in the verified package, so a fix to the updater takes effect in the very update that
            // brings it (until 2.3.0 the installed copy ran, and the "file in use" retry reached users one update late).
            // Packages without a script fall back to the installed one.
            var packagedScript = Path.Combine(payload, "Apply-Update.ps1");
            File.Copy(File.Exists(packagedScript) ? packagedScript : Path.Combine(install, "Apply-Update.ps1"), Path.Combine(stage, "Apply-Update.ps1"));
            return stage;
        }
        catch
        {
            if (Directory.Exists(stage)) Directory.Delete(stage, true);
            throw;
        }
    }

    private static void StartApply(string stage, bool restart)
    {
        var install = AppContext.BaseDirectory;
        var start = new ProcessStartInfo(Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.System),
            "WindowsPowerShell", "v1.0", "powershell.exe")) { UseShellExecute = false, CreateNoWindow = true };
        var arguments = new List<string> { "-NoProfile", "-ExecutionPolicy", "Bypass", "-WindowStyle", "Hidden", "-File", Path.Combine(stage, "Apply-Update.ps1"),
            "-StageDirectory", stage, "-InstallDirectory", Path.TrimEndingDirectorySeparator(install),
            "-ListenerProcessId", Environment.ProcessId.ToString() };
        if (!restart) arguments.Add("-NoRestart");
        foreach (var arg in arguments) start.ArgumentList.Add(arg);
        using var updater = Process.Start(start) ?? throw new InvalidOperationException("The updater could not start.");
    }
#elif ANDROID
    private static string AndroidPackage(string version) => Path.Combine(FileSystem.CacheDirectory, "app-updates", $"FamilyHub-ready-{version}.apk");
    private static Task<bool> OpenAndroidInstaller(string package) => Launcher.Default.OpenAsync(new OpenFileRequest("Install FamilyHub update",
        new ReadOnlyFile(package, "application/vnd.android.package-archive")));
#endif

    public static async Task InstallAsync(FamilyHubApi? api, PublicAppReleases publicReleases, AppRelease release, Action<int> progress)
    {
        var platform = Platform ?? throw new InvalidOperationException("Updates are unavailable on this platform.");
        using var metadataTimeout = new CancellationTokenSource(TimeSpan.FromSeconds(12));
        await publicReleases.RequireInstallableAsync(release, platform, Version.Parse(CurrentVersion), metadataTimeout.Token);
#if WINDOWS
        var prepared = WindowsPrepared(release.Version);
        var stage = prepared ? ReadyDirectory(release.Version) : await StageWindowsAsync(api, publicReleases, release, platform, progress);
        var handedOff = false;
        try
        {
            progress(100);
            StartApply(stage, restart: true);
            handedOff = true;
            Application.Current!.Quit();
        }
        finally
        {
            if (!handedOff && !prepared) Directory.Delete(stage, true);
        }
#elif ANDROID
        var ready = AndroidPackage(release.Version);
        if (File.Exists(ready))
        {
            progress(100);
            if (!await OpenAndroidInstaller(ready)) throw new InvalidOperationException("Could not open the Android package installer.");
            return;
        }
        var folder = Path.Combine(FileSystem.CacheDirectory, "app-updates");
        Directory.CreateDirectory(folder);
        foreach (var previous in Directory.EnumerateFiles(folder, "FamilyHub-*.apk")) File.Delete(previous);
        var package = Path.Combine(folder, $"FamilyHub-{Guid.NewGuid():N}.apk");
        try
        {
            using var timeout = new CancellationTokenSource(TimeSpan.FromMinutes(15));
            using var response = await publicReleases.OpenDownloadAsync(release, platform, timeout.Token);
            await using (var output = File.Open(package, FileMode.CreateNew))
                await PublicAppReleases.WriteVerifiedPackageAsync(response, output, release, progress, timeout.Token);
            if (!await OpenAndroidInstaller(package)) throw new InvalidOperationException("Could not open the Android package installer.");
        }
        catch { File.Delete(package); throw; }
#elif IOS
        if (OneTapUpdate)
        {
            // The Shortcut turns LocalDevVPN on, opens SideStore's install link for this IPA, then turns it off.
            var ipa = PublicAppReleases.IsPublic(release, platform) ? release.DownloadUrl
                : (api ?? throw new InvalidOperationException("Connect to your FamilyHub server or open Release history.")).ResolveUri(release.DownloadUrl).ToString();
            var run = "shortcuts://x-callback-url/run-shortcut?name=" + Uri.EscapeDataString(ShortcutName)
                + "&input=text&text=" + Uri.EscapeDataString(ipa)
                + "&x-success=" + Uri.EscapeDataString("familyhub://update-started")
                + "&x-error=" + Uri.EscapeDataString("familyhub://update-failed");
            if (!await Launcher.Default.TryOpenAsync(new Uri(run)))
                throw new InvalidOperationException("Shortcuts could not open. Open SideStore, then tap Update next to FamilyHub in My Apps.");
            return;
        }
        if (!await Launcher.Default.TryOpenAsync(new Uri("sidestore://")))
            throw new InvalidOperationException("Open SideStore, then tap Update next to FamilyHub in My Apps.");
#endif
    }
}
