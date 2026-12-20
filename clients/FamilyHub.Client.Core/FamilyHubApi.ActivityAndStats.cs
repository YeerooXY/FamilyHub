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
        string? status = null, double? duration = null, PlaybackResume? queue = null, long? queueRevision = null, long? epoch = null, bool localPlay = false, IReadOnlyList<string>? acks = null, int? queueIndex = null)
    {
        Dictionary<string, object?>? deviceInfo = null;
        if (deviceName is not null)
        {
            deviceInfo = new() { ["name"] = deviceName, ["kind"] = deviceKind, ["activation"] = activation, ["sequence"] = sequence, ["following_host"] = followingHost, ["remote_device"] = remoteDeviceId, ["can_queue"] = true };
            if (status is not null) deviceInfo["status"] = status;
            if (duration is not null) deviceInfo["duration"] = duration;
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

    public Task ControlPlaybackAsync(string fromDevice, string toDevice, string action, double? position = null, CancellationToken cancellationToken = default) =>
        RequestJsonAsync<System.Text.Json.JsonElement>(HttpMethod.Post, "/api/playback/control", new { from = fromDevice, to = toDevice, action, position }, cancellationToken);

    /// <summary>Adds songs to the queue of the device that plays this profile's music.</summary>
    public Task QueueOnDeviceAsync(string fromDevice, string toDevice, IReadOnlyList<string> trackIds, IReadOnlyList<PlaybackDeviceTrack>? songs, bool playNext, CancellationToken cancellationToken = default) =>
        RequestJsonAsync<System.Text.Json.JsonElement>(HttpMethod.Post, "/api/playback/control", new { from = fromDevice, to = toDevice, action = "queue", track_ids = trackIds, songs = songs ?? [], play_next = playNext }, cancellationToken);

    public Task<PlaybackTransferReceipt> TransferPlaybackAsync(string fromDevice, string toDevice, PlaybackResume resume, bool playing, CancellationToken cancellationToken = default) =>
        RequestJsonAsync<PlaybackTransferReceipt>(HttpMethod.Post, "/api/playback/transfer", new { from = fromDevice, to = toDevice, resume, playing }, cancellationToken);
}
