using Android.App;
using Android.Content;
using Android.Graphics;
using Android.Graphics.Drawables;
using Android.Media;
using Android.Media.Session;
using Android.Net;
using Android.Net.Wifi;
using Android.OS;
using FamilyHub.App.Services;
using FamilyHub.Client.Core;

namespace FamilyHub.App;

/// <summary>Keeps playback alive in the background and shows the media notification.</summary>
[Service(Exported = false, ForegroundServiceType = Android.Content.PM.ForegroundService.TypeMediaPlayback)]
internal sealed class PlaybackService : Service
{
    private sealed record Publication(Notification Notification, bool Playing, Action<bool> Report);
    private static Publication? latest;
    private static bool starting;
    private static PlaybackService? running;
    private Publication? published;
    private bool foreground;
    private const long IdleLockTimeoutMs = 15 * 60 * 1000;
    private readonly Handler lockHandler = new(Looper.MainLooper!);
    private readonly ScreenReceiver screenReceiver = new();
    private Action? lockTimeout;
    private PowerManager.WakeLock? wakeLock;
    private WifiManager.WifiLock? wifiLock;
    private bool needsLocks, audioPlaying;
    internal static bool IsStarted => starting || running is not null;
    /// <summary>Why Android refused the last notification or foreground start, for the playback attempt list.</summary>
    internal static string? LastError { get; private set; }
    internal static void Remember(Java.Lang.RuntimeException error) => Describe(error);
    private static string Describe(Java.Lang.RuntimeException error)
    {
        var text = $"{error.GetType().Name}: {error.Message}";
        return LastError = text.Length > 140 ? text[..140] : text;
    }

    internal static void Show(Context context, Notification notification, bool playing, Action<bool> report)
    {
        var pending = new Publication(notification, playing, report);
        latest = pending;
        pendingStop?.Cancel();
        pendingStop = null;
        // Android only lets a service enter the foreground right after a StartForegroundService call made while the
        // app is in use. Calling StartForeground again inside a service that already left the foreground is refused
        // ("mAllowStartForeground false"), so a service that is not in the foreground is started again instead.
        if (running is { } service && (service.InForeground || !playing)) service.Refresh(pending);
        else if (!starting)
        {
            try
            {
                starting = true;
                context.StartForegroundService(new Intent(context, typeof(PlaybackService)));
            }
            catch (Java.Lang.RuntimeException error)
            {
                starting = false;
                Android.Util.Log.Warn("FamilyHub", $"Playback service could not start: {Describe(error)}");
                report(false);
            }
        }
    }

    private static CancellationTokenSource? pendingStop;
    internal bool InForeground => foreground;

    // Between songs the queue is empty for a moment. Stopping and starting the service for every gap is what Android
    // punishes, so the service stays for a short grace period and only stops if nothing plays again.
    internal static void Clear(Context context)
    {
        UpdateLocks(false, false);
        if (latest is null && !IsStarted) return;
        latest = null;
        pendingStop?.Cancel();
        var stop = pendingStop = new CancellationTokenSource();
        _ = Task.Delay(TimeSpan.FromSeconds(20)).ContinueWith(_ =>
            MainThread.BeginInvokeOnMainThread(() =>
            {
                if (stop.IsCancellationRequested || latest is not null) return;
                pendingStop = null;
                starting = false;
                running = null;
                context.StopService(new Intent(context, typeof(PlaybackService)));
                (context.GetSystemService(NotificationService) as NotificationManager)?.Cancel(PlaybackControls.NotificationId);
            }));
    }

    public override IBinder? OnBind(Intent? intent) => null;

    public override void OnCreate()
    {
        base.OnCreate();
        using var filter = new IntentFilter(Intent.ActionScreenOff);
        filter.AddAction(Intent.ActionScreenOn);
        if (OperatingSystem.IsAndroidVersionAtLeast(33))
            RegisterReceiver(screenReceiver, filter, ReceiverFlags.NotExported);
        else
            RegisterReceiver(screenReceiver, filter);
    }

    internal static void UpdateLocks(bool active, bool playing)
    {
        if (running is { InForeground: true } service) service.SetLocks(active, playing && active);
    }

    private void SetLocks(bool active, bool playing)
    {
        if (active == needsLocks && playing == audioPlaying) return;
        if (!active) ReleaseLocks();
        else if (!needsLocks || playing)
        {
            try
            {
                if (wakeLock is null && GetSystemService(PowerService) is PowerManager power)
                {
                    wakeLock = power.NewWakeLock(WakeLockFlags.Partial, "FamilyHub:Playback");
                    wakeLock?.SetReferenceCounted(false);
                }
                if (wakeLock is { IsHeld: false }) wakeLock.Acquire();
            }
            catch (Java.Lang.RuntimeException error) { Android.Util.Log.Warn("FamilyHub", $"Playback wake lock: {Describe(error)}"); }
            try
            {
                if (wifiLock is null && ApplicationContext?.GetSystemService(WifiService) is WifiManager wifi)
                {
                    // High-performance mode keeps Wi-Fi awake with the screen off up to Android 13; low-latency mode only works
                    // while the screen is on (8 Dec 2026: the phone lost its route about two minutes after locking). Android 14
                    // ignores high-performance mode, so there the low-latency lock is the only one left.
#pragma warning disable CA1422
                    var mode = OperatingSystem.IsAndroidVersionAtLeast(34) ? WifiMode.FullLowLatency : WifiMode.FullHighPerf;
#pragma warning restore CA1422
                    wifiLock = wifi.CreateWifiLock(mode, "FamilyHub:Playback");
                    wifiLock?.SetReferenceCounted(false);
                }
                if (wifiLock is { IsHeld: false }) wifiLock.Acquire();
            }
            catch (Java.Lang.RuntimeException error) { Android.Util.Log.Warn("FamilyHub", $"Playback Wi-Fi lock: {Describe(error)}"); }
        }
        needsLocks = active;
        audioPlaying = playing;
        if (lockTimeout is not null) lockHandler.RemoveCallbacks(lockTimeout);
        lockTimeout = null;
        if (active && !playing)
        {
            lockTimeout = ReleaseLocks;
            lockHandler.PostDelayed(lockTimeout, IdleLockTimeoutMs);
        }
    }

    private void ReleaseLocks()
    {
        try { if (wakeLock?.IsHeld == true) wakeLock.Release(); }
        catch (Java.Lang.RuntimeException error) { Android.Util.Log.Warn("FamilyHub", $"Playback wake lock release: {Describe(error)}"); }
        try { if (wifiLock?.IsHeld == true) wifiLock.Release(); }
        catch (Java.Lang.RuntimeException error) { Android.Util.Log.Warn("FamilyHub", $"Playback Wi-Fi lock release: {Describe(error)}"); }
    }

    private sealed class ScreenReceiver : BroadcastReceiver
    {
        public override void OnReceive(Context? context, Intent? intent)
        {
            if (intent?.Action == Intent.ActionScreenOff) PlaybackControls.Current?.TraceScreen(false);
            else if (intent?.Action == Intent.ActionScreenOn) PlaybackControls.Current?.TraceScreen(true);
        }
    }

    public override StartCommandResult OnStartCommand(Intent? intent, StartCommandFlags flags, int startId)
    {
        var enterForeground = starting;
        starting = false;
        if (latest is { } pending)
        {
            running = this;
            if (!Refresh(pending, enterForeground) && enterForeground) StopSelf(startId);
            PlaybackControls.Current?.Handle(intent?.Action);
        }
        else StopSelf(startId);
        return StartCommandResult.NotSticky;
    }

    // The service stays in the foreground while paused, so resuming never has to start it again.
    private bool Refresh(Publication pending, bool enterForeground = false)
    {
        if (!enterForeground && ReferenceEquals(pending, published)) return true;
        try
        {
            if (enterForeground || pending.Playing && !foreground)
            {
                EnterForeground(pending.Notification);
                foreground = true;
                PlaybackControls.Current?.SyncLocks();
                if (pending.Playing)
                {
                    published = pending;
                    pending.Report(true);
                    return true;
                }
            }
            var notifications = (NotificationManager?)GetSystemService(NotificationService);
            if (notifications is null) { pending.Report(false); return false; }
            notifications.Notify(PlaybackControls.NotificationId, pending.Notification);
            published = pending;
            pending.Report(true);
            return true;
        }
        catch (Java.Lang.RuntimeException error)
        {
            Android.Util.Log.Warn("FamilyHub", $"Playback notification could not be published: {Describe(error)}");
            if (error is Android.App.ForegroundServiceStartNotAllowedException)
            {
                SetLocks(false, false);
                foreground = false;
                try { (GetSystemService(NotificationService) as NotificationManager)?.Notify(PlaybackControls.NotificationId, pending.Notification); }
                catch (Java.Lang.RuntimeException) { }
            }
            pending.Report(false);
            return false;
        }
    }

    private void EnterForeground(Notification notification)
    {
        if (OperatingSystem.IsAndroidVersionAtLeast(29))
            StartForeground(PlaybackControls.NotificationId, notification, Android.Content.PM.ForegroundService.TypeMediaPlayback);
        else StartForeground(PlaybackControls.NotificationId, notification);
    }

    public override void OnDestroy()
    {
        SetLocks(false, false);
        ReleaseLocks();
        wakeLock?.Dispose();
        wifiLock?.Dispose();
        lockHandler.Dispose();
        UnregisterReceiver(screenReceiver);
        screenReceiver.Dispose();
        if (ReferenceEquals(running, this)) running = null;
        base.OnDestroy();
    }
}
