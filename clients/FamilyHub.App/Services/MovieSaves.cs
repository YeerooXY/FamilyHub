using FamilyHub.Client.Core;
using Microsoft.Maui.Networking;

namespace FamilyHub.App.Services;

/// <summary>The films saved on this device for the profile that is signed in, and the work of saving them.</summary>
public sealed class MovieSaves
{
    private readonly MusicSession session;
    private readonly object gate = new();
    private string? profile;
    private FilmSaver? saver;
    public event Action? Changed;

    public MovieSaves(MusicSession session)
    {
        this.session = session;
        session.Changed += Follow;
        Connectivity.Current.ConnectivityChanged += (_, _) => saver?.ConnectionChanged();
        Follow();
    }

    public FilmSaver? Saver { get { Follow(); return saver; } }
    private string MobileKey => profile + ":films-mobile";
    private string SpeedKey => profile + ":films-speed";
    public static string Connection => OperatingSystem.IsWindows()
        ? Connectivity.Current.NetworkAccess == NetworkAccess.None ? "unknown" : "wifi" : ConnectionKind.Current;

    /// <summary>Whether films may use mobile data. Off until the person switches it on.</summary>
    public bool MobileData
    {
        get => Preferences.Default.Get(MobileKey, false);
        set { Preferences.Default.Set(MobileKey, value); saver?.ConnectionChanged(); Changed?.Invoke(); }
    }

    private bool connected;

    private void Follow()
    {
        lock (gate)
        {
            var root = session.User.Length > 0 ? session.Offline?.RootDirectory : null;
            if (root == profile)
            {
                if (session.Connected && !connected) saver?.ConnectionChanged();
                connected = session.Connected;
                return;
            }
            saver?.Dispose();
            (profile, saver, connected) = (root, null, session.Connected);
            if (root is null) return;
            var mine = new FilmSaver(new SavedFilmStore(root), new()
            {
                Api = () => session.Connected && session.Offline?.RootDirectory == root ? session.Api : null,
                Connection = () => Connection,
                MobileData = () => Preferences.Default.Get(root + ":films-mobile", false),
                FreeBytes = FreeBytes
            }, Preferences.Default.Get(root + ":films-speed", 0d));
            saver = mine;
            mine.Changed += () =>
            {
                if (!ReferenceEquals(saver, mine)) return;
                KeepRunning(mine);
                Changed?.Invoke();
            };
            mine.Start();
        }
        Changed?.Invoke();
    }

    public long FreeSpace => profile is { } root ? FreeBytes(root) : 0;

    private static long FreeBytes(string folder)
    {
#if ANDROID
        using var space = new Android.OS.StatFs(folder);
        return space.AvailableBytes;
#elif IOS
        using var url = Foundation.NSUrl.FromFilename(folder);
        return url.TryGetResource(Foundation.NSUrl.VolumeAvailableCapacityForImportantUsageKey, out var value) && value is Foundation.NSNumber bytes
            ? bytes.Int64Value : long.MaxValue;
#else
        return new DriveInfo(Path.GetPathRoot(folder)!).AvailableFreeSpace;
#endif
    }

    /// <summary>A file of a saved film, asked for by the player as /fh-film/key/name.</summary>
    public (Stream Content, string Type)? Open(string path) =>
        path.Split('/') is ["", "fh-film", var key, var name] ? saver?.Open(key, name) : null;

    private bool speedSaved;

    // Saving goes on while the app is in the background: Android shows it as a notification, an iPhone gives half a minute.
    private void KeepRunning(FilmSaver from)
    {
        var film = from.Films.FirstOrDefault(film => film.State == "saving");
        if (film is not null) speedSaved = false;
        else if (!speedSaved) { speedSaved = true; Preferences.Default.Set(SpeedKey, from.Speed); }
#if ANDROID
        MainThread.BeginInvokeOnMainThread(() => FilmSaveService.Show(film));
#elif IOS
        MainThread.BeginInvokeOnMainThread(() =>
        {
            var app = UIKit.UIApplication.SharedApplication;
            if (film is not null && background == UIKit.UIApplication.BackgroundTaskInvalid)
                background = app.BeginBackgroundTask("Save film", EndBackground);
            else if (film is null) EndBackground();
        });
#endif
    }

#if IOS
    private nint background = UIKit.UIApplication.BackgroundTaskInvalid;
    private void EndBackground()
    {
        if (background == UIKit.UIApplication.BackgroundTaskInvalid) return;
        var ending = background;
        background = UIKit.UIApplication.BackgroundTaskInvalid;
        UIKit.UIApplication.SharedApplication.EndBackgroundTask(ending);
    }
#endif
}
