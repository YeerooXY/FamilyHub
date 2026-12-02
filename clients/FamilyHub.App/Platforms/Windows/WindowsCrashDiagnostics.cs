using System.Text;
using System.Text.Json;
using System.Text.RegularExpressions;
using FamilyHub.Client.Core;

namespace FamilyHub.App;

/// <summary>
/// Records unhandled errors on Windows. The full text goes to %LOCALAPPDATA%\FamilyHub\crash (kept for support), and a short,
/// privacy-safe summary (exception type, three method names) is sent to the server on the next start, in the same
/// "client_exit" shape the Android app uses. Windows reported a bare system DLL (CoreMessagingXP.dll, 0xc000027b) for
/// crashes since 2.2.1, which hides the real cause.
/// </summary>
internal static class WindowsCrashDiagnostics
{
    private static readonly object gate = new();
    private static readonly Regex TypeName = new(@"^[A-Za-z_][A-Za-z0-9_`]{0,95}$", RegexOptions.Compiled);
    private static readonly Regex Method = new(@"^[A-Za-z_][A-Za-z0-9_.`]{0,95}$", RegexOptions.Compiled);
    private static int sending;

    private static string Folder => Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "FamilyHub", "crash");
    private static string Pending => Path.Combine(Folder, "pending-exit.json");

    private sealed record Summary(string Type, string[] Frames, string? AppFrame, long Timestamp);

    internal static void Start()
    {
        try
        {
            AppDomain.CurrentDomain.UnhandledException += (_, args) => { if (args.ExceptionObject is Exception error) Capture(error, "AppDomain"); };
            TaskScheduler.UnobservedTaskException += (_, args) => Capture(args.Exception, "Task");
        }
        catch (Exception) { } // Diagnostics must never stop the app from starting.
    }

    /// <summary>Hook for the WinUI application's own unhandled-exception event.</summary>
    internal static void Capture(Exception error, string source)
    {
        try
        {
            lock (gate)
            {
                Directory.CreateDirectory(Folder);
                var text = new StringBuilder().AppendLine($"{DateTime.Now:O} source={source} version={AppInfoVersion()}").AppendLine(error.ToString());
                File.WriteAllText(Path.Combine(Folder, $"crash-{DateTime.Now:yyyyMMdd-HHmmss}.log"), text.ToString());
                foreach (var old in new DirectoryInfo(Folder).GetFiles("crash-*.log").OrderByDescending(f => f.LastWriteTimeUtc).Skip(5)) old.Delete();
                File.WriteAllText(Pending, JsonSerializer.Serialize(Summarise(error)));
            }
        }
        catch (Exception) { }
    }

    private static string AppInfoVersion() =>
        typeof(WindowsCrashDiagnostics).Assembly.GetName().Version?.ToString() ?? "unknown";

    private static Summary Summarise(Exception error)
    {
        var root = error is AggregateException { InnerExceptions.Count: > 0 } aggregate ? aggregate.InnerExceptions[0] : error;
        var type = root.GetType().Name;
        var frames = new List<string>();
        string? appFrame = null;
        foreach (var frame in new System.Diagnostics.StackTrace(root, false).GetFrames())
        {
            var method = frame.GetMethod();
            if (method?.DeclaringType is not { } owner) continue;
            var name = $"{owner.Name}.{method.Name}";
            if (!Method.IsMatch(name)) continue;
            if (frames.Count < 3) frames.Add(name);
            if (appFrame is null && owner.Namespace?.StartsWith("FamilyHub", StringComparison.Ordinal) == true) appFrame = name;
        }
        return new Summary(TypeName.IsMatch(type) ? type : "Exception", [.. frames], appFrame, DateTimeOffset.UtcNow.ToUnixTimeSeconds());
    }

    internal static async Task SendAsync(FamilyHubApi api, string path)
    {
        if (!File.Exists(Pending) || Interlocked.Exchange(ref sending, 1) != 0) return;
        try
        {
            Summary? summary;
            try { summary = JsonSerializer.Deserialize<Summary>(File.ReadAllText(Pending)); }
            catch (Exception) { File.Delete(Pending); return; }
            if (summary is null) { File.Delete(Pending); return; }
            using var timeout = new CancellationTokenSource(TimeSpan.FromSeconds(3));
            await api.RequestJsonAsync<JsonElement>(HttpMethod.Post, path, new
            {
                stage = "client_exit",
                reason = "crash",
                importance = "unknown",
                age_s = (int?)null,
                screen_off_s = (int?)null,
                exception = summary.Type,
                frames = summary.Frames,
                app_frame = summary.AppFrame,
                js_identifier = (string?)null,
                js_message = (string?)null
            }, timeout.Token, background: true);
            File.Delete(Pending);
        }
        catch (Exception) { } // Kept for the next connection.
        finally { Volatile.Write(ref sending, 0); }
    }
}
