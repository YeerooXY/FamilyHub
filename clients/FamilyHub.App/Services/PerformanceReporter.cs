using System.Diagnostics;
using System.Text.Json;
using FamilyHub.Client.Core;

namespace FamilyHub.App.Services;

public sealed class PerformanceReporter : IDisposable
{
    private const string EnabledKey = "familyhub.performance-metrics";
    private const string InstallKey = "familyhub.performance-install";
    private readonly object gate = new();
    private readonly PeriodicTimer timer = new(TimeSpan.FromMinutes(10));
    private readonly Queue<long> attempts = new();
    private volatile bool enabled = Preferences.Default.Get(EnabledKey, true);
    private MusicSession? session;
    private PerformanceSummary requests = new();
    private JsonElement pending;
    private string? server;
    private long started = Stopwatch.GetTimestamp();
    private int sending, generation;

    public bool Enabled
    {
        get => enabled;
        set
        {
            lock (gate)
            {
                if (enabled == value) return;
                Preferences.Default.Set(EnabledKey, value);
                enabled = value;
                if (!value) Reset(server);
            }
            EnabledChanged?.Invoke();
        }
    }

    internal event Action? EnabledChanged;
    internal Func<Task<PerformanceProbeBatch?>>? FlushProbe { get; set; }

    internal void Attach(MusicSession musicSession)
    {
        session = musicSession;
        session.UiActiveChanged += OnUiActiveChanged;
        _ = ReportPeriodicallyAsync();
    }

    internal void RecordRequest(FamilyHubApi api, RequestPerformance request)
    {
        if (!Enabled || request.Route == "POST " + MusicSession.PerformancePath) return;
        var origin = api.ServerOrigin.AbsoluteUri;
        lock (gate)
        {
            if (!Enabled || session?.Server != origin) return;
            if (server != origin) Reset(origin);
            requests.Record(request);
        }
    }

    private void Reset(string? origin)
    {
        server = origin;
        requests = new();
        pending = default;
        started = Stopwatch.GetTimestamp();
        generation++;
    }

    private void OnUiActiveChanged()
    {
        if (session?.UiActive == false) _ = TrySendAsync();
    }

    private async Task ReportPeriodicallyAsync()
    {
        while (await timer.WaitForNextTickAsync().ConfigureAwait(false))
            if (session?.UiActive == true) await TrySendAsync().ConfigureAwait(false);
    }

    internal async Task TrySendAsync()
    {
        if (!Enabled || session is not { Connected: true } active || AppUpdater.Platform is not { } platform
            || !BackgroundUpdate.Unmetered() || Interlocked.Exchange(ref sending, 1) != 0) return;
        try
        {
            var origin = active.Server;
            bool retry;
            int currentGeneration;
            lock (gate)
            {
                if (server != origin) Reset(origin);
                var now = Stopwatch.GetTimestamp();
                while (attempts.TryPeek(out var first) && Stopwatch.GetElapsedTime(first, now) >= TimeSpan.FromHours(1)) attempts.Dequeue();
                if (!Enabled || attempts.Count == 6) return;
                retry = pending.ValueKind != JsonValueKind.Undefined;
                currentGeneration = generation;
            }

            var flush = FlushProbe;
            var probe = !retry && flush is not null ? await flush().ConfigureAwait(false) : null;
            using var timeout = new CancellationTokenSource(TimeSpan.FromSeconds(10));
            Task send;
            lock (gate)
            {
                if (!Enabled || currentGeneration != generation || active.Server != origin) return;
                if (!retry)
                {
                    if (!requests.HasRequests && (probe?.Screens.Count ?? 0) == 0 && probe?.Start.ToHomeMs is null) return;
                    var now = Stopwatch.GetTimestamp();
                    var period = (int)Math.Clamp(Stopwatch.GetElapsedTime(started, now).TotalSeconds, 1, int.MaxValue);
                    pending = requests.CreateBatch(AppUpdater.CurrentVersion, platform == "windows-x64" ? "windows" : platform, InstallId(), period, probe);
                    requests = new();
                    started = now;
                }
                if (!active.Connected || !BackgroundUpdate.Unmetered()) return;
                attempts.Enqueue(Stopwatch.GetTimestamp());
                send = active.SendPerformanceAsync(origin, pending, timeout.Token);
            }

            await send.ConfigureAwait(false);
            lock (gate)
                if (generation == currentGeneration) pending = default;
        }
        catch (Exception error) when (error is HttpRequestException or FamilyHubApiException or OperationCanceledException
            or InvalidOperationException or IOException or JsonException) { }
        finally { Volatile.Write(ref sending, 0); }
    }

    private static string InstallId()
    {
        var install = Preferences.Default.Get(InstallKey, "");
        if (Guid.TryParseExact(install, "N", out _)) return install;
        install = Guid.NewGuid().ToString("N");
        Preferences.Default.Set(InstallKey, install);
        return install;
    }

    public void Dispose()
    {
        if (session is not null) session.UiActiveChanged -= OnUiActiveChanged;
        timer.Dispose();
    }
}
