namespace FamilyHub.App.Services;

// Movie playback covers the whole window. Android: landscape that follows the sensor, without status and navigation bars.
// iPhone: no status bar. Other platforms leave the window as it is.
public static class PlayerScreen
{
    /// <summary>True while a film covers the window. Set last, so a missed "leave" cannot be mistaken for playing.</summary>
    public static bool Playing { get; private set; }

    /// <summary>
    /// Puts the window back to normal on a start or a return to the app. The player forces landscape and hides the
    /// system bars; if the page was torn down while a film played (a reload, a crash, a sign-in change), nothing called
    /// "leave", and the main menu would stay rotated with the bars hidden.
    /// </summary>
    public static void ResetIfIdle()
    {
        if (!Playing) Apply(false);
    }

    public static void Set(bool playing)
    {
        Playing = playing;
        Apply(playing);
    }

    /// <summary>True while the open screen is laid out for a phone held upright (games, Hub, Leaderboard).</summary>
    public static bool Portrait { get; private set; }

    /// <summary>
    /// Keeps a phone upright on screens that a sideways window squeezes (owner, 13 Dec 2026). Tablets and computers
    /// rotate freely, and a playing film keeps landscape.
    /// </summary>
    public static void SetPortrait(bool portrait)
    {
        portrait &= Microsoft.Maui.Devices.DeviceInfo.Current.Idiom == Microsoft.Maui.Devices.DeviceIdiom.Phone;
        if (Portrait == portrait) return;
        Portrait = portrait;
        if (!Playing) Apply(false);
    }

    private static void Apply(bool playing)
    {
#if ANDROID
        var activity = Microsoft.Maui.ApplicationModel.Platform.CurrentActivity;
        if (activity?.Window is not { } window) return;
        activity.RunOnUiThread(() =>
        {
            activity.RequestedOrientation = playing ? Android.Content.PM.ScreenOrientation.SensorLandscape
                : Portrait ? Android.Content.PM.ScreenOrientation.SensorPortrait : Android.Content.PM.ScreenOrientation.Unspecified;
            // The film also gets the strip beside the camera, as on the iPhone (owner, 27 Dec 2026).
            FillWindow(playing);
            if (OperatingSystem.IsAndroidVersionAtLeast(28) && window.Attributes is { } attributes)
            {
                attributes.LayoutInDisplayCutoutMode = playing ? Android.Views.LayoutInDisplayCutoutMode.ShortEdges : Android.Views.LayoutInDisplayCutoutMode.Default;
                window.Attributes = attributes;
            }
            var bars = AndroidX.Core.View.WindowCompat.GetInsetsController(window, window.DecorView);
            if (bars is null) return;
            if (playing)
            {
                bars.SystemBarsBehavior = AndroidX.Core.View.WindowInsetsControllerCompat.BehaviorShowTransientBarsBySwipe;
                bars.Hide(AndroidX.Core.View.WindowInsetsCompat.Type.SystemBars());
            }
            else bars.Show(AndroidX.Core.View.WindowInsetsCompat.Type.SystemBars());
        });
#elif IOS
        // iPhone: hide the status bar (time and battery) while the film covers the window.
        Microsoft.Maui.ApplicationModel.MainThread.BeginInvokeOnMainThread(() =>
        {
            // The app delegate reads Portrait; ask iOS to read it again so an upright-only screen turns back at once.
            if (OperatingSystem.IsIOSVersionAtLeast(16))
                foreach (var scene in UIKit.UIApplication.SharedApplication.ConnectedScenes)
                    if (scene is UIKit.UIWindowScene { KeyWindow.RootViewController: { } root }) root.SetNeedsUpdateOfSupportedInterfaceOrientations();
            if (Microsoft.Maui.Controls.Application.Current?.Windows.FirstOrDefault()?.Page is not { } page) return;
            FillWindow(playing);
            var ios = page.On<Microsoft.Maui.Controls.PlatformConfiguration.iOS>();
            Microsoft.Maui.Controls.PlatformConfiguration.iOSSpecific.Page.SetPrefersStatusBarHidden(ios, playing
                ? Microsoft.Maui.Controls.PlatformConfiguration.iOSSpecific.StatusBarHiddenMode.True
                : Microsoft.Maui.Controls.PlatformConfiguration.iOSSpecific.StatusBarHiddenMode.Default);
        });
#endif
    }

#if ANDROID || IOS
    // MAUI keeps the page clear of the camera and the home bar, which left a frame around the film, on the phone and on a mirrored
    // TV (owner, 26 Dec 2026). A film gets the whole screen; the page keeps its controls clear itself.
    private static void FillWindow(bool playing)
    {
        if (Microsoft.Maui.Controls.Application.Current?.Windows.FirstOrDefault()?.Page is Microsoft.Maui.Controls.ContentPage { Content: Microsoft.Maui.Controls.Layout layout })
            layout.SafeAreaEdges = playing ? Microsoft.Maui.SafeAreaEdges.None : Microsoft.Maui.SafeAreaEdges.Default;
    }
#endif
}
