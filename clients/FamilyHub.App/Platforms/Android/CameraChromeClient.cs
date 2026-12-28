using Android.Webkit;
using WebView = Android.Webkit.WebView;

namespace FamilyHub.App;

/// <summary>
/// Lets the app's own pages use the camera, for barcodes. Android's web view refuses every request unless the app answers it;
/// the system then asks the person once. Files and new windows go to the client the web view had.
/// </summary>
internal sealed class CameraChromeClient(WebChromeClient inner) : WebChromeClient
{
    public override void OnPermissionRequest(PermissionRequest? request)
    {
        if (request is null) return;
        var ours = request.Origin?.Host == "0.0.0.1" && request.GetResources() is [PermissionRequest.ResourceVideoCapture];
        if (!ours) { request.Deny(); return; }
        _ = Answer(request);
    }

    private static async Task Answer(PermissionRequest request)
    {
        try
        {
            var allowed = await MainThread.InvokeOnMainThreadAsync(Permissions.RequestAsync<Permissions.Camera>);
            MainThread.BeginInvokeOnMainThread(() =>
            {
                if (allowed == PermissionStatus.Granted) request.Grant([PermissionRequest.ResourceVideoCapture]);
                else request.Deny();
            });
        }
        catch (Exception problem) when (problem is PermissionException or InvalidOperationException or Java.Lang.IllegalStateException)
        {
            MainThread.BeginInvokeOnMainThread(request.Deny);
        }
    }

    public override bool OnShowFileChooser(WebView? webView, IValueCallback? filePathCallback, FileChooserParams? fileChooserParams) =>
        inner.OnShowFileChooser(webView, filePathCallback, fileChooserParams);

    public override bool OnCreateWindow(WebView? view, bool isDialog, bool isUserGesture, Android.OS.Message? resultMsg) =>
        inner.OnCreateWindow(view, isDialog, isUserGesture, resultMsg);
}
