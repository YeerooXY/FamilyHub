using System.Net;
using System.Net.Http.Json;
using System.Text.Json;
using System.Text.RegularExpressions;

namespace FamilyHub.Client.Core;

public sealed partial class FamilyHubApi
{
    public Task<ServerStatistics> GetServerStatsAsync(CancellationToken cancellationToken = default, bool leaderboard = false, bool background = false) =>
        RequestJsonAsync<ServerStatistics>(HttpMethod.Get, leaderboard ? "/api/activity/stats" : "/api/server/stats", cancellationToken: cancellationToken, background: background);

    // A foreground request: it also keeps this profile listed as online for the next minute.
    public Task<OnlineActivity> GetOnlineActivityAsync(CancellationToken cancellationToken = default) =>
        RequestJsonAsync<OnlineActivity>(HttpMethod.Get, "/api/activity/online", cancellationToken: cancellationToken);

    public Task<ServerHealthNow> GetServerHealthNowAsync(CancellationToken cancellationToken) =>
        RequestJsonAsync<ServerHealthNow>(HttpMethod.Get, "/api/server/stats/now", cancellationToken: cancellationToken, background: true);

    public Task<ServerSeeding> GetServerSeedingAsync(CancellationToken cancellationToken) =>
        RequestJsonAsync<ServerSeeding>(HttpMethod.Get, "/api/server/seeding", cancellationToken: cancellationToken, background: true);

    public Task<ServerHealthHistory> GetServerHealthHistoryAsync(string range, CancellationToken cancellationToken) =>
        RequestJsonAsync<ServerHealthHistory>(HttpMethod.Get, "/api/server/stats?range=" + Uri.EscapeDataString(range),
            cancellationToken: cancellationToken, background: true);

    public Task<ActivityReceipt> ReportPlaybackActivityAsync(string deviceId, bool playing, CancellationToken cancellationToken = default, IReadOnlyList<ListeningCounter>? counters = null, string? counterDeviceId = null, MusicTrack? track = null, string? deviceName = null, string? deviceKind = null, double? position = null, long activation = 0, long sequence = 0, bool followingHost = false, string remoteDeviceId = "", bool background = false,
        string? status = null, double? duration = null, PlaybackResume? queue = null, long? queueRevision = null, long? epoch = null, bool localPlay = false, IReadOnlyList<string>? acks = null, int? queueIndex = null,
        double? volume = null, IReadOnlyList<string>? accepts = null, bool inBackground = false, bool resting = false)
    {
        Dictionary<string, object?>? deviceInfo = null;
        if (deviceName is not null)
        {
            deviceInfo = new() { ["name"] = deviceName, ["kind"] = deviceKind, ["activation"] = activation, ["sequence"] = sequence, ["following_host"] = followingHost, ["remote_device"] = remoteDeviceId, ["can_queue"] = true };
            if (status is not null) deviceInfo["status"] = status;
            if (duration is not null) deviceInfo["duration"] = duration;
            if (volume is not null) deviceInfo["volume"] = volume;
            if (accepts is not null) deviceInfo["accepts"] = accepts;
            if (inBackground) deviceInfo["in_background"] = true;
            if (resting) deviceInfo["resting"] = true;
            if (queue is not null)
            {
                var state = new Dictionary<string, object?> { ["track_ids"] = queue.TrackIds, ["index"] = queue.Index };
                if (queue.Shuffle is { } shuffle) state["shuffle"] = shuffle;
                if (queue.RepeatMode is { } repeatMode) state["repeat_mode"] = repeatMode;
                if (queue.Autoplay is { } autoplay) state["autoplay"] = autoplay;
                if (queue.Radio) state["radio"] = true;
                if (queue.Queued is not null) state["queued"] = queue.Queued;
                if (queue.Songs is not null) state["songs"] = queue.Songs;
                deviceInfo["queue"] = state;
            }
            else if (queueIndex is not null) deviceInfo["queue"] = new { index = queueIndex };
            if (queueRevision is not null) deviceInfo["queue_rev"] = queueRevision;
            if (epoch is not null) deviceInfo["epoch"] = epoch;
            if (epoch is not null || localPlay) deviceInfo["local_play"] = localPlay;
            if (acks is { Count: > 0 }) deviceInfo["acks"] = acks;
        }
        return RequestJsonAsync<ActivityReceipt>(HttpMethod.Post, "/api/playback/activity", new { device_id = deviceId, playing, counters, counter_device_id = counterDeviceId, track = track is null ? null : new { id = track.Id, title = track.Title, channel = track.Channel },
            device_info = deviceInfo, position }, cancellationToken, background);
    }

    public Task<PlaybackDevicesResponse> GetPlaybackDevicesAsync(string deviceId, CancellationToken cancellationToken = default, bool background = false) =>
        RequestJsonAsync<PlaybackDevicesResponse>(HttpMethod.Get, "/api/playback/devices?device_id=" + Uri.EscapeDataString(deviceId), cancellationToken: cancellationToken, background: background);

    /// <summary>The songs another device of this profile plays from, with the revision its row in the device list names.</summary>
    public Task<PlaybackDeviceQueue> GetDeviceQueueAsync(string deviceId, CancellationToken cancellationToken = default) =>
        RequestJsonAsync<PlaybackDeviceQueue>(HttpMethod.Get, "/api/playback/devices/" + Uri.EscapeDataString(deviceId) + "/queue", cancellationToken: cancellationToken, background: true);

    public Task<PlaybackTransferReceipt> TakeOverPlaybackAsync(string fromDevice, string toDevice, CancellationToken cancellationToken = default, bool startPlaying = false) =>
        RequestJsonAsync<PlaybackTransferReceipt>(HttpMethod.Post, "/api/playback/takeover", new { from = fromDevice, to = toDevice, start_playing = startPlaying }, cancellationToken);

    public async Task<bool> WaitForHandoffAsync(string id, string target, CancellationToken token)
    {
        if (string.IsNullOrWhiteSpace(id)) return false;
        var path = "/api/playback/handoff/" + Uri.EscapeDataString(id);
        while (true)
        {
            token.ThrowIfCancellationRequested();
            try
            {
                var status = await RequestJsonAsync<HandoffStatus>(HttpMethod.Get, path, cancellationToken: token, background: true);
                if (status.Target != target || status.State != "pending")
                    return status.Target == target && status.State == "ready";
            }
            catch (HttpRequestException) { }
            catch (FamilyHubApiException e) when (e.StatusCode is 408 or 429 or >= 500) { }
            await Task.Delay(500, token);
        }
    }

    /// <summary>Sends a press to another device. "volume", "shuffle" and "repeat" carry the new value.</summary>
    public Task ControlPlaybackAsync(string fromDevice, string toDevice, string action, double? position = null, CancellationToken cancellationToken = default, object? value = null) =>
        RequestJsonAsync<System.Text.Json.JsonElement>(HttpMethod.Post, "/api/playback/control", new { from = fromDevice, to = toDevice, action, position, value }, cancellationToken);

    private sealed record PressWait(bool Ring, bool Full);

    /// <summary>Waits until another device sends this one something: true then, false after about twenty seconds, null when the server
    /// has no place left to wait. Its length and a connection lost meanwhile say nothing about the server, so it is not measured and
    /// starts no reconnect; the regular check-in does both.</summary>
    public async Task<bool?> WaitForPressAsync(string deviceId, CancellationToken cancellationToken)
    {
        // A connection that went silent meanwhile is given up a little after the server's own limit.
        using var limit = CancellationTokenSource.CreateLinkedTokenSource(cancellationToken);
        limit.CancelAfter(TimeSpan.FromSeconds(30));
        using var response = await SendCoreAsync(HttpMethod.Get, "/api/playback/wait?device_id=" + Uri.EscapeDataString(deviceId), null,
            limit.Token, 0, null, null, background: true, measurement: null, reportFailure: false);
        await EnsureSuccessAsync(response, limit.Token);
        var answer = await response.Content.ReadFromJsonAsync<PressWait>(JsonOptions, limit.Token);
        return answer is { Full: true } ? null : answer is { Ring: true };
    }

    /// <summary>Adds songs to the queue of the device that plays this profile's music.</summary>
    public Task QueueOnDeviceAsync(string fromDevice, string toDevice, IReadOnlyList<string> trackIds, IReadOnlyList<PlaybackDeviceTrack>? songs, bool playNext, CancellationToken cancellationToken = default) =>
        RequestJsonAsync<System.Text.Json.JsonElement>(HttpMethod.Post, "/api/playback/control", new { from = fromDevice, to = toDevice, action = "queue", track_ids = trackIds, songs = songs ?? [], play_next = playNext }, cancellationToken);

    public Task<PlaybackTransferReceipt> TransferPlaybackAsync(string fromDevice, string toDevice, PlaybackResume resume, bool playing, CancellationToken cancellationToken = default) =>
        RequestJsonAsync<PlaybackTransferReceipt>(HttpMethod.Post, "/api/playback/transfer", new { from = fromDevice, to = toDevice, resume, playing }, cancellationToken);
}
