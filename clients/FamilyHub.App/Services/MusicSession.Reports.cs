using System.Text.Json;
using FamilyHub.Client.Core;

namespace FamilyHub.App.Services;

/// <summary>
/// One report path for every feature (8 Dec 2026): an area, an event and a cause category go to /api/app/reports, where
/// each becomes one server journal line. Reports wait on the device while offline (up to 200, oldest dropped) and keep
/// their original time. Only categories travel: exception type names and short codes, never messages, URLs or user text.
/// </summary>
public sealed partial class MusicSession
{
    private const string AppReportsPath = "/api/app/reports", AppReportsKey = "familyhub:app-reports";
    private const int AppReportsKept = 200;

    private sealed record PendingAppReport(string Area, string Event, string? Reason, long OccurredAtMs);

    private readonly object appReportLock = new();
    private Queue<PendingAppReport>? appReports;
    private bool appReportsSending;

    private bool platformReportsAttached;

    /// <summary>Connects platform logs (the Android network log) to this session once.</summary>
    internal void AttachPlatformReports()
    {
        if (platformReportsAttached) return;
        platformReportsAttached = true;
#if ANDROID
        AndroidNetworkLog.Attach((@event, code) => ReportCode("network", @event, code));
#endif
    }

    /// <summary>Reports a failure in <paramref name="area"/>, one of AREAS in music_web/listening/app_reports.py: the server
    /// refuses any other, and the report is lost. Safe to call from any thread and in any catch block: it never throws.</summary>
    public void Report(string area, string @event, Exception? error = null)
    {
        // A network failure while the app already knows it is offline says nothing new; the network log covers it.
        if (!Connected && error is HttpRequestException or TimeoutException or OperationCanceledException or IOException) return;
        // A page that closed mid-call, or work the app cancelled itself, is not a fault (13 Dec 2026).
        if (error is Microsoft.JSInterop.JSDisconnectedException || error is OperationCanceledException { InnerException: not TimeoutException }) return;
        ReportCode(area, @event, Cause(error));
    }

    // One fault inside a timer or a render loop reports once a minute, never once a frame.
    private readonly Dictionary<string, long> lastReported = [];
    private const long RepeatReportMs = 60_000;

    /// <summary>Reports an event with a short code as its cause, such as a network transport name.</summary>
    public void ReportCode(string area, string @event, string? code)
    {
        try
        {
            lock (appReportLock)
            {
                var now = Environment.TickCount64;
                var key = area + "/" + @event + "/" + code;
                if (lastReported.TryGetValue(key, out var last) && now - last < RepeatReportMs) return;
                lastReported[key] = now;
                if (lastReported.Count > 500) lastReported.Clear();
                var queue = AppReportQueue();
                if (queue.Count >= AppReportsKept) queue.Dequeue();
                queue.Enqueue(new(area, @event, code, DateTimeOffset.UtcNow.ToUnixTimeMilliseconds()));
                PersistAppReports(queue);
            }
            FlushAppReports();
        }
        catch (Exception)
        {
            // Reporting must never break the feature that reports.
        }
    }

    internal static string? Cause(Exception? error) => error switch
    {
        null => null,
        FamilyHubApiException api => "FamilyHubApiException:" + api.StatusCode,
        _ => error.GetType().Name,
    };

    internal void FlushAppReports()
    {
        if (!Connected || Api is not { } api) return;
        lock (appReportLock)
        {
            if (appReportsSending || AppReportQueue().Count == 0) return;
            appReportsSending = true;
        }
        _ = FlushAppReportsAsync(api);
    }

    private async Task FlushAppReportsAsync(FamilyHubApi api)
    {
        var platform = DeviceInfo.Current.Platform == DevicePlatform.Android ? "android"
            : DeviceInfo.Current.Platform == DevicePlatform.iOS ? "ios"
            : DeviceInfo.Current.Platform == DevicePlatform.WinUI ? "windows" : "other";
        var version = AppUpdater.CurrentVersion; // the package's own version is 0.1.0.0 on Windows
        try
        {
            while (true)
            {
                PendingAppReport entry;
                lock (appReportLock)
                {
                    if (!Connected || !ReferenceEquals(api, Api) || !AppReportQueue().TryPeek(out var next))
                    {
                        appReportsSending = false;
                        return;
                    }
                    entry = next;
                }
                using var timeout = new CancellationTokenSource(TimeSpan.FromSeconds(3));
                try
                {
                    await api.RequestJsonAsync<JsonElement>(HttpMethod.Post, AppReportsPath, new
                    {
                        area = entry.Area, @event = entry.Event, reason = entry.Reason,
                        occurred_at_ms = entry.OccurredAtMs, platform, version
                    }, timeout.Token, background: true).ConfigureAwait(false);
                }
                catch (FamilyHubApiException error) when (error.StatusCode is 400 or 404 or 405)
                {
                    // An older server, or a report outside its allow-list: drop it rather than retry forever.
                }
                lock (appReportLock)
                {
                    var queue = AppReportQueue();
                    if (queue.TryPeek(out var head) && ReferenceEquals(head, entry))
                    {
                        queue.Dequeue();
                        PersistAppReports(queue);
                    }
                }
            }
        }
        catch (Exception)
        {
            // Release the queue on any failure, including Android (Java) exceptions; the next report or reconnect retries.
            lock (appReportLock) appReportsSending = false;
        }
    }

    private Queue<PendingAppReport> AppReportQueue()
    {
        if (appReports is not null) return appReports;
        PendingAppReport[] saved = [];
        try { saved = JsonSerializer.Deserialize<PendingAppReport[]>(Preferences.Default.Get(AppReportsKey, "[]")) ?? []; }
        catch (Exception error) when (error is JsonException or IOException or UnauthorizedAccessException or InvalidOperationException) { }
        return appReports = new(saved.TakeLast(AppReportsKept));
    }

    private static void PersistAppReports(Queue<PendingAppReport> queue)
    {
        try { Preferences.Default.Set(AppReportsKey, JsonSerializer.Serialize(queue)); }
        catch (Exception error) when (error is IOException or UnauthorizedAccessException or InvalidOperationException) { }
    }
}
