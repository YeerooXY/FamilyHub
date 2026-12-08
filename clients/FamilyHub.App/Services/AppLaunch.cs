namespace FamilyHub.App.Services;

/// <summary>When the operating system started this app process, as Unix milliseconds, for the startup timing.</summary>
internal static class AppLaunch
{
    public static double? StartedAtUnixMs()
    {
        try
        {
#if ANDROID
            var sinceStart = Android.OS.SystemClock.ElapsedRealtime() - Android.OS.Process.StartElapsedRealtime;
            return Java.Lang.JavaSystem.CurrentTimeMillis() - sinceStart;
#elif WINDOWS
            return new DateTimeOffset(System.Diagnostics.Process.GetCurrentProcess().StartTime).ToUnixTimeMilliseconds();
#else
            return null;
#endif
        }
        catch (Exception)
        {
            return null;
        }
    }
}
