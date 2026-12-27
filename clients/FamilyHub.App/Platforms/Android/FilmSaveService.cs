using Android.App;
using Android.Content;
using Android.Content.PM;
using Android.OS;
using FamilyHub.App.Services;
using FamilyHub.Client.Core;

namespace FamilyHub.App;

/// <summary>Keeps the app awake while a film is saved, with a quiet notification that shows how far it is.</summary>
[Service(Exported = false, ForegroundServiceType = ForegroundService.TypeDataSync)]
internal sealed class FilmSaveService : Service
{
    private const string Channel = "film-saves";
    private const int NotificationId = 4102;
    private static SavedFilm? film;
    private static FilmSaveService? running;
    private static bool starting;
    private static int shownPercent = -1;
    private static long refusedAt = -60_000;
    private PowerManager.WakeLock? wake;

    private static string T(string key) => (IPlatformApplication.Current?.Services.GetService(typeof(AppStrings)) as AppStrings)?[key].Value ?? key;
    private static int Percent => film is { } saving ? (int)(100 * saving.SavedSeconds / Math.Max(1, saving.Seconds)) : 0;

    internal static void Show(SavedFilm? saving)
    {
        film = saving;
        var context = global::Android.App.Application.Context;
        if (saving is null)
        {
            if (running is not null) context.StopService(new Intent(context, typeof(FilmSaveService)));
            return;
        }
        if (running is { } service) { service.Refresh(); return; }
        if (starting || System.Environment.TickCount64 - refusedAt < 60_000) return;
        starting = true;
        try { context.StartForegroundService(new Intent(context, typeof(FilmSaveService))); }
        catch (Java.Lang.RuntimeException error)
        {
            // Android refuses a start from the background. The film goes on when the app is open again.
            starting = false;
            refusedAt = System.Environment.TickCount64;
            global::Android.Util.Log.Warn("FamilyHub", "Film saving could not start its service: " + error.GetType().Name);
        }
    }

    public override IBinder? OnBind(Intent? intent) => null;

    public override StartCommandResult OnStartCommand(Intent? intent, StartCommandFlags flags, int startId)
    {
        starting = false;
        running = this;
        try
        {
            if (OperatingSystem.IsAndroidVersionAtLeast(29)) StartForeground(NotificationId, Build(), ForegroundService.TypeDataSync);
            else StartForeground(NotificationId, Build());
            if (film is null) { StopSelf(); return StartCommandResult.NotSticky; }
            if (wake is null && GetSystemService(PowerService) is PowerManager power)
            {
                wake = power.NewWakeLock(WakeLockFlags.Partial, "FamilyHub:FilmSave");
                wake?.Acquire(6 * 60 * 60 * 1000);
            }
        }
        catch (Java.Lang.RuntimeException error)
        {
            global::Android.Util.Log.Warn("FamilyHub", "Film saving could not stay in the foreground: " + error.GetType().Name);
            StopSelf();
        }
        return StartCommandResult.NotSticky;
    }

    // Android 15 gives this kind of work six hours a day, then asks it to stop. What was saved stays.
    [System.Runtime.Versioning.SupportedOSPlatform("android35.0")]
    public override void OnTimeout(int startId, ForegroundService foregroundServiceType) => StopSelf();

    public override void OnDestroy()
    {
        if (wake is { IsHeld: true }) wake.Release();
        wake?.Dispose();
        wake = null;
        running = null;
        starting = false;
        shownPercent = -1;
        base.OnDestroy();
    }

    private void Refresh()
    {
        if (Percent == shownPercent) return;
        (GetSystemService(NotificationService) as NotificationManager)?.Notify(NotificationId, Build());
    }

    private Notification Build()
    {
        shownPercent = Percent;
        using var channel = new NotificationChannel(Channel, T("Saving films"), NotificationImportance.Low);
        channel.SetShowBadge(false);
        (GetSystemService(NotificationService) as NotificationManager)?.CreateNotificationChannel(channel);
        var builder = new Notification.Builder(this, Channel).SetSmallIcon(global::Android.Resource.Drawable.StatSysDownload)
            .SetContentTitle(film?.Title ?? T("Saving films")).SetContentText(T("Saving films")).SetOngoing(true).SetOnlyAlertOnce(true)
            .SetProgress(100, shownPercent, false);
        if (PackageManager?.GetLaunchIntentForPackage(PackageName!) is { } open)
            builder.SetContentIntent(PendingIntent.GetActivity(this, 0, open, PendingIntentFlags.Immutable));
        return builder.Build();
    }
}
