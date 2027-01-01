using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using System.Text.Json.Serialization;
using FamilyHub.Client.Core;

namespace FamilyHub.App.Services;

public sealed partial class MusicSession
{
    public void ObserveListening(MusicTrack? track, int index, double position, bool playing)
    {
        activityTrack = track;
        if (!PlaybackPreferences.ListeningHistoryPaused) listeningJournal?.Observe(track?.Id, index, position, playing);
        else listeningJournal?.InvalidateBaseline();
    }

    public void InvalidateListeningBaseline() => listeningJournal?.InvalidateBaseline();

    public void FlushListening() => listeningJournal?.Flush();

    public long PlaybackActivation { get; private set; }

    public void MarkLocalPlayback()
    {
        localPlaybackEpoch = playbackEpoch ?? 0;
        PlaybackActivation = Math.Max(DateTime.UtcNow.Ticks, Math.Max(PlaybackActivation, activationWatermark) + 1);
    }

    /// <summary>This app's id in "Connect to a device"; new on every start, like the activity device.</summary>
    public string DeviceId => activityDevice;

    public static string DeviceName => DeviceInfo.Current.Platform == DevicePlatform.WinUI ? Environment.MachineName : DeviceInfo.Current.Name is { Length: > 0 } name ? name : DeviceInfo.Current.Model;

    public static string DeviceKind => DeviceInfo.Current.Platform == DevicePlatform.WinUI ? "windows" : DeviceInfo.Current.Platform == DevicePlatform.Android ? "android"
        : DeviceInfo.Current.Platform == DevicePlatform.MacCatalyst ? "mac" : DeviceInfo.Current.Idiom == DeviceIdiom.Tablet ? "ipad" : DeviceInfo.Current.Platform == DevicePlatform.iOS ? "iphone" : "other";

    public bool MeteredNetwork { get; set; }

    /// <summary>A computer can be sent music while its window is behind others, and any device can be told to play again for a while after
    /// another one paused it. The server has to know such devices: an older one would show the person as online.</summary>
    public bool StaysReachable => serverKnowsBackground && (AwaitsPlay || !MeteredNetwork && DeviceKind is "windows" or "mac");
    private bool serverKnowsBackground;

    /// <summary>Another device paused this one a short while ago, and Play can come from there.</summary>
    public bool AwaitsPlay => Environment.TickCount64 < playAwaitedUntil;
    private long playAwaitedUntil;
    /// <summary>As long as a paused phone keeps itself awake (PlaybackService.IdleLockTimeoutMs). An iPhone ends it earlier by itself.</summary>
    public const double AwaitPlayMinutes = 15;
    public void AwaitPlay(double minutes = AwaitPlayMinutes) => playAwaitedUntil = minutes > 0 ? Environment.TickCount64 + (long)(minutes * 60_000) : 0;

    /// <summary>The other devices have to hear of a pause here: they still see this one playing, or one of them asked for it.</summary>
    public bool OwesReport => lastActivityPlaying || pendingAcks.Count > 0;

    /// <summary>The server has not answered for a while: after sleep, a restart or a lost connection.</summary>
    public bool OutOfTouch => !Connected || lastServerAnswer is not { } last || Environment.TickCount64 - last > 60_000;

    /// <summary>Raised for playback transfers and another device becoming active.</summary>
    public event Action<PlaybackHandover>? PlaybackHandedOver;

    /// <summary>Raised for each play/pause/next/previous/seek the controlling device sends.</summary>
    public event Action<PlaybackControl>? RemoteControlReceived;

    public event Func<Task>? PlaybackCheckInRequested;

    /// <summary>Raised after a press for another device, whose id it carries, has reached the server: that device's new state is worth
    /// looking up soon.</summary>
    public event Action<string>? RemotePressed;

    /// <summary>Sends a press to another device of this profile. "volume", "shuffle" and "repeat" carry the new value.</summary>
    public async Task ControlPlaybackAsync(string deviceId, string action, double? position = null, object? value = null)
    {
        if (Api is not { } api) throw new InvalidOperationException("Connect to the server to control another device.");
        await api.ControlPlaybackAsync(DeviceId, deviceId, action, position, value: value);
        RemotePressed?.Invoke(deviceId);
    }

    // What other devices may change here. An iPhone leaves its volume to its buttons: it reports none and does not take one.
    private static readonly string[] TakesVolume = ["volume", "shuffle", "repeat", "stop"], KeepsVolume = ["shuffle", "repeat", "stop"];

    public bool HasReceivedPlaybackCommand(string id) { lock (handovers) return handovers.Contains(id); }

    private bool RememberPlaybackCommand(string id) { lock (handovers) return handovers.Add(id); }

    public void RetryPauseCommand(string id) { lock (handovers) handovers.Remove(id); }

    public bool IsCurrentPlaybackCommand(PlaybackHandover command) => command.Epoch is null || command.Epoch == playbackEpoch;

    public void AcknowledgePlaybackCommand(string id)
    {
        pendingAcks.Add(id);
        _ = RequestPlaybackCheckInAsync();
    }

    /// <summary>How long an idle device may wait now. A change can have sent a report between two ticks, and a device that skips a tick
    /// after that leaves the server's list for a moment.</summary>
    public TimeSpan NextCheckIn
    {
        get
        {
            var wait = IdleHeartbeatSeconds * 1000 - (Environment.TickCount64 - lastActivity);
            return TimeSpan.FromMilliseconds(wait > 200 ? wait : IdleHeartbeatSeconds * 1000);
        }
    }

    public Task ReportPlaybackActivityAsync(bool playing, double? position = null, bool followingHost = false, string remoteDeviceId = "", bool background = true,
        string? status = null, double? duration = null, MusicTrack? track = null, IReadOnlyList<MusicTrack>? queue = null, int queueIndex = -1, bool force = false,
        bool? shuffle = null, string? repeatMode = null, bool? autoplay = null, bool radio = false,
        IReadOnlySet<MusicTrack>? queued = null, double? volume = null)
    {
        if (DateTime.UtcNow - lastHistorySync > TimeSpan.FromMinutes(UiActive || playing ? 1 : 10)) { lastHistorySync = DateTime.UtcNow; _ = SyncHistoryAsync(); }
        if (queue is not null)
        {
            // A radio holds suggestions without a recording yet. One of them made the whole queue invalid, and "Play here" on
            // another device was refused (20 Dec 2026), so only the recordings are reported, as in the saved queue.
            queueIndex = queueIndex >= 0 && queueIndex < queue.Count && !queue[queueIndex].IsDeezerSuggestion
                ? queue.Take(queueIndex).Count(t => !t.IsDeezerSuggestion) : -1;
            var idsChanged = !ReferenceEquals(queue, observedQueue)
                && !queue.Where(t => !t.IsDeezerSuggestion).Select(t => t.Id).SequenceEqual(queueIds);
            observedQueue = queue;
            if (idsChanged) queueIds = queue.Where(t => !t.IsDeezerSuggestion).Select(t => t.Id).ToArray();
            var modes = (shuffle, repeatMode, autoplay, radio);
            var positions = queued is { Count: > 0 } ? QueueSongs.Positions(queue.Where(t => !t.IsDeezerSuggestion).ToList(), queued, queueIndex) ?? [] : [];
            // A queued song that has started is simply behind the index; anything else is a change to report.
            var queuedChanged = !positions.SequenceEqual(queuedPositions.Where(at => at > queueIndex));
            queuedPositions = positions;
            if (idsChanged || queuedChanged || activityQueueIndex != queueIndex || queueModes != modes) queueRevision++;
            activityQueueIndex = queueIndex;
            queueModes = modes;
        }
        return SendPlaybackActivityAsync(new(playing, position, followingHost, remoteDeviceId, background, status, duration, status is null ? activityTrack : track, force, volume));
    }

    private async Task SendPlaybackActivityAsync(Activity activity)
    {
        var api = Api;
        if (!Connected || api is null || !UiActive && !activity.Playing && !HandoffPending && !StaysReachable && !OwesReport) return;
        if (activityInFlight)
        {
            pendingActivity = activity with { Background = activity.Background && pendingActivity?.Background != false, Force = activity.Force || pendingActivity?.Force == true };
            if (activity.Force)
            {
                pendingActivityCompletion ??= new(TaskCreationOptions.RunContinuationsAsynchronously);
                await pendingActivityCompletion.Task;
            }
            return;
        }
        var trackId = activity.Track?.Id ?? "";
        var activation = PlaybackActivation;
        var profileVersion = accountVersion;
        var activityAt = Environment.TickCount64;
        var sameApi = ReferenceEquals(api, lastActivityApi);
        var revision = queueRevision;
        // After a minute without a check-in the server discards the device and its queue.
        var needsFullQueue = !sameApi || activityAt - lastActivity >= 60_000 || sentQueueIds is null;
        var queueChanged = needsFullQueue || revision != sentQueueRevision;
        var localPlay = activity.Playing && !activity.FollowingHost && activity.RemoteDeviceId.Length == 0 && activity.Status != "paused"
            && activation != 0 && activation != lastActivityActivation;
        var acks = pendingAcks.ToArray();
        // Allow timer jitter around five-second check-ins (server expiry is 15 seconds).
        var interval = !activity.Playing && activity.Status != "buffering" && !HandoffPending
            ? IdleHeartbeatSeconds : 5;
        // A volume slider that is being dragged is reported once a second at most.
        if (!activity.Force && acks.Length == 0 && !queueChanged && !localPlay && trackId == lastActivityTrackId
            && (activity.Volume == lastActivityVolume || activityAt - lastActivity < 1000)
            && activity.Playing == lastActivityPlaying && activity.Status == lastActivityStatus && activity.Duration == lastActivityDuration
            && activity.FollowingHost == lastActivityFollowingHost && activity.RemoteDeviceId == lastActivityRemoteDevice && activityAt - lastActivity < interval * 1000 - 200) return;
        var ids = queueIds;
        var modes = queueModes;
        var queued = queuedPositions;
        var start = 0;
        int? compactIndex = null;
        PlaybackResume? snapshot = null;
        if (queueChanged && revision != 0 && activityQueueIndex >= 0 && activityQueueIndex < queueIds.Length)
        {
            // Keep the published 1000-track window until the playhead leaves it.
            start = ReferenceEquals(sentQueueIds, ids) && activityQueueIndex >= sentQueueStart && activityQueueIndex < sentQueueStart + 1000
                ? sentQueueStart : Math.Min(activityQueueIndex, Math.Max(0, ids.Length - 1000));
            if (compactQueue && !needsFullQueue && ReferenceEquals(sentQueueIds, ids) && start == sentQueueStart && modes == sentQueueModes
                && queued.SequenceEqual(sentQueuedPositions.Where(at => at > activityQueueIndex)))
                compactIndex = activityQueueIndex - start;
            else
            {
                var songs = observedQueue?.Where(t => !t.IsDeezerSuggestion).Skip(start).Take(1000).ToList() ?? [];
                var current = activityQueueIndex - start;
                snapshot = new()
                {
                    Queued = queued.Where(at => at >= start && at < start + 1000).Select(at => at - start).ToList() is { Count: > 0 } places ? places : null,
                    Songs = QueueSongs.Names(songs.Skip(current).Concat(songs.Take(current))),
                    TrackIds = ids.Skip(start).Take(1000).ToList(), Index = activityQueueIndex - start,
                    Shuffle = modes.Shuffle, RepeatMode = modes.RepeatMode, Autoplay = modes.Autoplay, Radio = modes.Radio
                };
                if (!snapshot.IsValid) snapshot = null;
            }
        }
        if (queueChanged && compactIndex is null && revision != 0)
            snapshot ??= new() { Index = -1, Shuffle = modes.Shuffle, RepeatMode = modes.RepeatMode, Autoplay = modes.Autoplay, Radio = modes.Radio };
        activityInFlight = true;
        try
        {
            using var timeout = new CancellationTokenSource(TimeSpan.FromSeconds(4));
            var journal = listeningJournal;
            var counters = journal?.Pending();
            var receipt = await api.ReportPlaybackActivityAsync(activityDevice, activity.Playing, timeout.Token, counters, journal?.DeviceId, activity.Track, DeviceName, DeviceKind,
                activity.Position, activation, ++activitySequence, activity.FollowingHost, activity.RemoteDeviceId, activity.Background,
                activity.Status, activity.Duration, snapshot, revision, localPlay ? localPlaybackEpoch : playbackEpoch, localPlay, acks, compactIndex,
                activity.Volume, activity.Volume is null ? KeepsVolume : TakesVolume, inBackground: !UiActive,
                // A computer behind other windows is there to be sent music. Its paused song takes no other device's own bar away.
                resting: !UiActive && !AwaitsPlay && !OwesReport);
            if (receipt.CountersAccepted && journal is not null && counters is { Count: > 0 }) journal.Acknowledge(counters);
            if (profileVersion != accountVersion || !ReferenceEquals(api, Api)) return;
            var announced = receipt.RestartInSeconds is >= 0 and <= 60;
            lastServerAnswer = Environment.TickCount64;
            var noticeChanged = restartAnnounced != announced;
            restartAnnounced = announced;
            serverKnowsBackground = receipt.InBackground;
            if (ReconnectingToServer) ServerAnswered();
            else if (noticeChanged) Changed?.Invoke();
            var epoch = receipt.Epoch ?? receipt.Command?.Epoch;
            var serverRestarted = epoch < playbackEpoch;
            playbackEpoch = epoch ?? playbackEpoch;
            pendingAcks.ExceptWith(acks);
            lastActivity = activityAt; lastActivityPlaying = activity.Playing; lastActivityTrackId = trackId; lastActivityApi = api;
            if (localPlay) lastActivityActivation = activation;
            lastActivityStatus = activity.Status; lastActivityDuration = activity.Duration; lastActivityVolume = activity.Volume;
            lastActivityFollowingHost = activity.FollowingHost; lastActivityRemoteDevice = activity.RemoteDeviceId;
            sentQueueRevision = revision;
            sentQueueIds = serverRestarted ? null : ids;
            sentQueueModes = modes;
            if (queueChanged && compactIndex is null) sentQueuedPositions = queued;
            if (queueChanged) sentQueueStart = start;
            if (receipt.Command is { } command) activationWatermark = Math.Max(activationWatermark, command.Activation);
            if (activation == PlaybackActivation && !activity.FollowingHost)
            {
                if (receipt.Command is { } handover && (handover is { Action: "play", Resume.IsValid: true } || handover is { Action: "pause", DeviceId.Length: 32 }) && RememberPlaybackCommand(handover.Id))
                    PlaybackHandedOver?.Invoke(handover);
                foreach (var control in receipt.Controls) if (controlsSeen.Add(control.Id)) RemoteControlReceived?.Invoke(control);
            }
            else if (activation != PlaybackActivation) PlaybackActivation = Math.Max(PlaybackActivation, activationWatermark + 1);
        }
        catch (FamilyHubApiException error) when (error.StatusCode == 400 && compactIndex is not null && ReferenceEquals(api, Api))
        {
            // Older servers require track_ids on index changes. Retry the latest check-in in full.
            compactQueue = false;
            pendingActivity ??= activity;
        }
        catch (Exception error) when (error is HttpRequestException or FamilyHubApiException or OperationCanceledException or ObjectDisposedException)
        {
            if (profileVersion == accountVersion) HandleServerFailure(api, error);
        }
        finally
        {
            activityInFlight = false;
            var pending = pendingActivity; pendingActivity = null;
            var completion = pendingActivityCompletion; pendingActivityCompletion = null;
            try { if (pending is { } next) await SendPlaybackActivityAsync(next); }
            finally { completion?.TrySetResult(); }
        }
    }

    public void SavePlaybackLocally(PlaybackResume? value)
    {
        if (value is not { IsValid: true } || Offline is null) return;
        value = value with { Queued = null, Songs = null };
        try { Offline.SavePlayback(value with { UpdatedAt = DateTimeOffset.UtcNow.ToUnixTimeMilliseconds() }); }
        catch (Exception error) when (error is IOException or UnauthorizedAccessException) { }
    }

    public async Task SavePlaybackAsync(PlaybackResume? value, bool background = false)
    {
        SavePlaybackLocally(value);
        if (value is not { IsValid: true } || !Connected || Api is null) return;
        value = value with { Queued = null, Songs = null };
        var owner = User; var api = Api; var version = accountVersion;
        await playbackSaveGate.WaitAsync();
        try
        {
            if (version != accountVersion) return;
            using var timeout = new CancellationTokenSource(TimeSpan.FromSeconds(4));
            var identity = Server + "|" + owner + "|" + value.Radio + "|" + string.Join(",", value.TrackIds);
            var full = identity != savedQueueIdentity;
            try
            {
                await api.RequestJsonAsync<SavedPlayback>(full ? HttpMethod.Put : HttpMethod.Patch, "/api/profile/playback",
                    new { profile_id = owner, playback = full ? (object)value : new { track_id = value.TrackIds[value.Index], index = value.Index, position = value.Position } }, timeout.Token, background);
                savedQueueIdentity = identity;
            }
            catch (FamilyHubApiException) { savedQueueIdentity = ""; throw; }
        }
        catch (Exception error) when (error is HttpRequestException or OperationCanceledException or FamilyHubApiException or JsonException) { }
        finally { playbackSaveGate.Release(); }
    }

    public async Task<PlaybackResume?> GetPlaybackAsync()
    {
        var local = Offline?.GetPlayback();
        var owner = User; var version = accountVersion;
        if (Connected && Api is not null)
        {
            try
            {
                using var timeout = new CancellationTokenSource(TimeSpan.FromSeconds(4));
                var remote = await Api.RequestJsonAsync<SavedPlayback>(HttpMethod.Get, "/api/profile/playback", cancellationToken: timeout.Token, background: true);
                EnsureCurrent(version);
                if (remote.ProfileId == owner && remote.Playback is { IsValid: true } state && (local is null || state.UpdatedAt > local.UpdatedAt))
                { Offline?.SavePlayback(state); return state; }
            }
            catch (Exception error) when (error is HttpRequestException or OperationCanceledException or FamilyHubApiException or IOException or JsonException) { }
        }
        return version == accountVersion ? local : null;
    }
}
