namespace FamilyHub.App;

/// <summary>
/// The family reaches the server through Tailscale away from home. When the server is unreachable the app checks
/// whether Tailscale is on and offers to turn it on (16 Dec 2026). Windows can connect it directly; Android only
/// lets the user tap Connect in the Tailscale app, so there the button opens it. Other systems get no button.
/// </summary>
public static class Tailscale
{
    public static bool CanConnectHere => OperatingSystem.IsWindows();

    /// <summary>True when Tailscale is on, false when it is installed and off, null when it is missing or the check failed.</summary>
    public static async Task<bool?> IsOnAsync(CancellationToken token)
    {
#if WINDOWS
        if (!File.Exists(Cli)) return null;
        var (code, output) = await RunAsync("status --json", TimeSpan.FromSeconds(5), token);
        if (code is null) return null;
        try
        {
            using var status = System.Text.Json.JsonDocument.Parse(output);
            return status.RootElement.TryGetProperty("BackendState", out var state) && state.GetString() == "Running";
        }
        catch (System.Text.Json.JsonException) { return false; }
#elif ANDROID
        await Task.CompletedTask;
        if (LaunchIntent() is null) return null;
        var connectivity = Android.App.Application.Context.GetSystemService(Android.Content.Context.ConnectivityService) as Android.Net.ConnectivityManager;
        if (connectivity?.ActiveNetwork is not { } network) return false;
        return connectivity.GetNetworkCapabilities(network)?.HasTransport(Android.Net.TransportType.Vpn) == true;
#else
        await Task.CompletedTask;
        return null;
#endif
    }

    /// <summary>Windows: connects Tailscale, and opens its app when that is not enough (signed out). Android: opens the Tailscale app.</summary>
    public static async Task TurnOnAsync(CancellationToken token)
    {
#if WINDOWS
        await RunAsync("up", TimeSpan.FromSeconds(20), token);
        if (await IsOnAsync(token) == true) return;
        if (File.Exists(Gui)) System.Diagnostics.Process.Start(new System.Diagnostics.ProcessStartInfo(Gui) { UseShellExecute = true });
#elif ANDROID
        await Task.CompletedTask;
        if (LaunchIntent() is { } intent)
        {
            intent.AddFlags(Android.Content.ActivityFlags.NewTask);
            Android.App.Application.Context.StartActivity(intent);
        }
#else
        await Task.CompletedTask;
#endif
    }

#if WINDOWS
    private static string Folder => Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.ProgramFiles), "Tailscale");
    private static string Cli => Path.Combine(Folder, "tailscale.exe");
    private static string Gui => Path.Combine(Folder, "tailscale-ipn.exe");

    private static async Task<(int? Code, string Output)> RunAsync(string arguments, TimeSpan limit, CancellationToken token)
    {
        try
        {
            using var process = System.Diagnostics.Process.Start(new System.Diagnostics.ProcessStartInfo(Cli, arguments)
            {
                CreateNoWindow = true, UseShellExecute = false, RedirectStandardOutput = true, RedirectStandardError = true
            });
            if (process is null) return (null, "");
            using var timeout = CancellationTokenSource.CreateLinkedTokenSource(token);
            timeout.CancelAfter(limit);
            var output = process.StandardOutput.ReadToEndAsync(timeout.Token);
            try { await process.WaitForExitAsync(timeout.Token); }
            catch (OperationCanceledException) { try { process.Kill(); } catch (InvalidOperationException) { } return (null, ""); }
            return (process.ExitCode, await output);
        }
        catch (System.ComponentModel.Win32Exception) { return (null, ""); }
    }
#endif

#if ANDROID
    private static Android.Content.Intent? LaunchIntent() =>
        Android.App.Application.Context.PackageManager?.GetLaunchIntentForPackage("com.tailscale.ipn");
#endif
}
