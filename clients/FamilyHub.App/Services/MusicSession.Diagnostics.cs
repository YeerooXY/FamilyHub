using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using System.Text.Json.Serialization;
using FamilyHub.Client.Core;

namespace FamilyHub.App.Services;

public sealed partial class MusicSession
{
    internal sealed record PlaybackObservation(string Stage, DateTimeOffset Time, double Position, string? Reason);

    internal sealed record LocalPlaybackAttempt(string Id, string Title, DateTimeOffset Started,
        Dictionary<string, int> Stages, PlaybackObservation[]? Observations = null);

    internal void RememberPlaybackAttempt(string action, MusicTrack track, DateTimeOffset started)
    {
        lock (localPlaybackAttempts)
        {
            var attempt = LocalAttempt(action);
            if (attempt.Title.Length == 0)
                localPlaybackAttempts[(Server, User, action)] = attempt with { Title = track.Title, Started = started };
        }
    }

    internal LocalPlaybackAttempt[] RecentPlaybackAttempts()
    {
        var cutoff = DateTimeOffset.UtcNow.AddMinutes(-30);
        lock (localPlaybackAttempts)
            return localPlaybackAttempts.Where(pair => pair.Key.Server == Server && pair.Key.Profile == User)
                .Select(pair => pair.Value with { Stages = new(pair.Value.Stages) })
                .Concat(ReadPlaybackLog()).DistinctBy(item => item.Id)
                .Where(item => item.Started >= cutoff || item.Observations?.LastOrDefault()?.Time >= cutoff)
                .OrderByDescending(item => item.Observations?.LastOrDefault()?.Time ?? item.Started).Take(32).ToArray();
    }

    internal void RecordPlaybackObservation(string id, string stage, double position, string? reason)
    {
        if (string.IsNullOrEmpty(User) || string.IsNullOrEmpty(Server) || !double.IsFinite(position)) return;
        var now = DateTimeOffset.UtcNow;
        long elapsed;
        position = Math.Clamp(position, 0, 86400);
        lock (localPlaybackAttempts)
        {
            var key = (Server, User, id);
            if (!localPlaybackAttempts.TryGetValue(key, out var attempt) || string.IsNullOrWhiteSpace(attempt.Title)) return;
            var previous = attempt.Observations ?? [];
            if (previous.LastOrDefault() is { } last && last.Stage == stage && stage != "checkpoint"
                && now - last.Time < TimeSpan.FromSeconds(1)) return;
            var observation = new PlaybackObservation(stage, now, position, reason);
            if (previous.LastOrDefault()?.Stage == "checkpoint" && stage == "checkpoint")
                previous = previous[..^1];
            var updated = attempt with { Observations = [.. previous.TakeLast(23), observation] };
            localPlaybackAttempts[key] = updated;
            PersistPlaybackAttempt(updated);
            elapsed = (long)(now - updated.Started).TotalMilliseconds;
        }
        if (stage != "checkpoint" && !stage.StartsWith("notification_", StringComparison.Ordinal)
            && elapsed is >= 0 and <= 3600000)
            QueuePlaybackDiagnostic(new(id, stage, elapsed, (int)(position * 1000),
                stage.StartsWith("native_", StringComparison.Ordinal) || stage == "next_warmup_failed"
                    ? reason : null, now.ToUnixTimeMilliseconds()));
    }

    private void PersistPlaybackAttempt(LocalPlaybackAttempt attempt)
    {
        var cutoff = DateTimeOffset.UtcNow.AddMinutes(-30);
        var log = ReadPlaybackLog().Where(item => item.Id != attempt.Id && item.Observations?.LastOrDefault()?.Time >= cutoff)
            .Prepend(attempt).Take(12);
        try { Preferences.Default.Set(PlaybackLogKey, JsonSerializer.Serialize(log)); }
        catch (Exception error) when (error is IOException or UnauthorizedAccessException or InvalidOperationException) { }
    }

    private LocalPlaybackAttempt[] ReadPlaybackLog()
    {
        try { return JsonSerializer.Deserialize<LocalPlaybackAttempt[]>(Preferences.Default.Get(PlaybackLogKey, "[]")) ?? []; }
        catch (Exception error) when (error is JsonException or IOException or UnauthorizedAccessException or InvalidOperationException)
        { return []; }
    }

    internal void ReportPlaybackStage(string action, string stage, long elapsed, string? reason)
    {
        if (elapsed is < 0 or > 3600000) return;
        lock (localPlaybackAttempts)
        {
            var attempt = LocalAttempt(action);
            attempt.Stages.TryAdd("client_" + stage, (int)elapsed);
            if (stage is "failed" or "cancelled" && attempt.Observations is { Length: > 0 })
                PersistPlaybackAttempt(attempt);
        }
        QueuePlaybackDiagnostic(new(action, stage, elapsed, null, reason, DateTimeOffset.UtcNow.ToUnixTimeMilliseconds()));
    }

    private sealed record PendingPlaybackDiagnostic(string Action, string Stage, long Elapsed, int? PositionMs,
        string? Reason, long? OccurredAtMs);

    private sealed class PlaybackDiagnosticQueue(IEnumerable<PendingPlaybackDiagnostic> pending)
    {
        public readonly Queue<PendingPlaybackDiagnostic> Pending = new(pending);
        public bool Sending;
    }

    private void QueuePlaybackDiagnostic(PendingPlaybackDiagnostic diagnostic)
    {
        if (string.IsNullOrEmpty(User) || string.IsNullOrEmpty(Server)) return;
        var key = PlaybackDiagnosticKey;
        lock (playbackDiagnosticQueues)
        {
            var queue = PlaybackDiagnosticsFor(key);
            if (queue.Pending.Count >= 128) queue.Pending.Dequeue();
            queue.Pending.Enqueue(diagnostic);
            PersistPlaybackDiagnostics(key, queue);
        }
        FlushPlaybackDiagnostics();
    }

    internal void FlushPlaybackDiagnostics()
    {
        FlushAppReports();
        if (!Connected || Api is not { } api || string.IsNullOrEmpty(User) || string.IsNullOrEmpty(Server)) return;
        var key = PlaybackDiagnosticKey;
        PlaybackDiagnosticQueue queue;
        lock (playbackDiagnosticQueues)
        {
            queue = PlaybackDiagnosticsFor(key);
            if (queue.Sending || queue.Pending.Count == 0) return;
            queue.Sending = true;
        }
        _ = FlushPlaybackDiagnosticsAsync(api, key, queue);
    }

    private async Task FlushPlaybackDiagnosticsAsync(FamilyHubApi api, string key, PlaybackDiagnosticQueue queue)
    {
        try
        {
            while (true)
            {
                PendingPlaybackDiagnostic entry;
                lock (playbackDiagnosticQueues)
                {
                    if (!Connected || !ReferenceEquals(api, Api) || !queue.Pending.TryPeek(out var next))
                    {
                        queue.Sending = false;
                        return;
                    }
                    entry = next;
                }
                using var timeout = new CancellationTokenSource(TimeSpan.FromSeconds(3));
                try
                {
                    await api.RequestJsonAsync<JsonElement>(HttpMethod.Post, PlaybackDiagnosticsPath, new
                    {
                        action = entry.Action, stage = entry.Stage, elapsed_ms = entry.Elapsed,
                        position_ms = entry.PositionMs, reason = entry.Reason, occurred_at_ms = entry.OccurredAtMs
                    }, timeout.Token, background: true).ConfigureAwait(false);
                }
                catch (FamilyHubApiException error) when (error.StatusCode is 400 or 404 or 405)
                {
                    // An older server may reject a new diagnostic stage.
                }
                lock (playbackDiagnosticQueues)
                {
                    if (ReferenceEquals(queue.Pending.TryPeek(out var head) ? head : null, entry))
                    {
                        queue.Pending.Dequeue();
                        PersistPlaybackDiagnostics(key, queue);
                    }
                }
            }
        }
        catch (Exception)
        {
            // Any failure, including Android (Java) exceptions, must release the queue. A queue left marked as sending
            // dropped every later report until the app restarted (27 Nov 2026). The next report or reconnect retries.
            lock (playbackDiagnosticQueues) queue.Sending = false;
        }
    }

    public string? LastExitReason =>
#if ANDROID
        AndroidExitDiagnostics.LastExitReason;

    internal void ReportPreviousExit()
    {
        if (Connected && Api is { } api)
            _ = AndroidExitDiagnostics.SendAsync(api, PlaybackDiagnosticsPath);
    }
#elif WINDOWS
        null;

    internal void ReportPreviousExit()
    {
        if (Connected && Api is { } api)
            _ = WindowsCrashDiagnostics.SendAsync(api, PlaybackDiagnosticsPath);
    }
#else
        null;
#endif
}
