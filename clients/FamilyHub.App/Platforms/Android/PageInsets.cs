using AndroidX.Core.View;
using Insets = AndroidX.Core.Graphics.Insets;
using View = Android.Views.View;

namespace FamilyHub.App;

/// <summary>
/// Tells the page only about the bars it really lies under. MAUI already keeps the page below the status bar, but newer web views
/// reported that bar to the page again while the keyboard was open: a black strip covered the search box (owner, 28 Dec 2026).
/// A film fills the whole screen, so there the page still learns where the camera is.
/// </summary>
internal sealed class PageInsets : Java.Lang.Object, IOnApplyWindowInsetsListener, View.IOnLayoutChangeListener
{
    private (int, int, int, int) last;

    internal static void Watch(View page)
    {
        var watcher = new PageInsets();
        ViewCompat.SetOnApplyWindowInsetsListener(page, watcher);
        page.AddOnLayoutChangeListener(watcher);
        ViewCompat.RequestApplyInsets(page);
    }

    // How far each side of the page already is from the edge of the window.
    private static (int Left, int Top, int Right, int Bottom) Gaps(View page)
    {
        var at = new int[2];
        page.GetLocationInWindow(at);
        var root = page.RootView;
        return (at[0], at[1], (root?.Width ?? 0) - at[0] - page.Width, (root?.Height ?? 0) - at[1] - page.Height);
    }

    public WindowInsetsCompat? OnApplyWindowInsets(View? page, WindowInsetsCompat? insets)
    {
        if (page is null || insets is null) return insets;
        var gaps = last = Gaps(page);
        Insets Remaining(Insets? bars) => Insets.Of(Math.Max(0, (bars?.Left ?? 0) - gaps.Item1), Math.Max(0, (bars?.Top ?? 0) - gaps.Item2),
            Math.Max(0, (bars?.Right ?? 0) - gaps.Item3), Math.Max(0, (bars?.Bottom ?? 0) - gaps.Item4))!;
        var told = new WindowInsetsCompat.Builder(insets);
        foreach (var type in new[] { WindowInsetsCompat.Type.StatusBars(), WindowInsetsCompat.Type.NavigationBars(), WindowInsetsCompat.Type.CaptionBar() })
            told.SetInsets(type, Remaining(insets.GetInsets(type)));
        var camera = Remaining(insets.GetInsets(WindowInsetsCompat.Type.DisplayCutout()));
        told.SetInsets(WindowInsetsCompat.Type.DisplayCutout(), camera);
        if (camera.Equals(Insets.None)) told.SetDisplayCutout(null);
        return ViewCompat.OnApplyWindowInsets(page, told.Build()!);
    }

    // The bars are reported before the page has moved, so ask again once it lies somewhere else.
    public void OnLayoutChange(View? page, int left, int top, int right, int bottom, int oldLeft, int oldTop, int oldRight, int oldBottom)
    {
        if (page is not null && Gaps(page) != last) page.Post(() => ViewCompat.RequestApplyInsets(page));
    }
}
