using System.Diagnostics;
using FamilyHub.Client.Core;

namespace FamilyHub.App.Services;

/// <summary>This device among the others of its profile: it reports what it plays, carries out what they send, and follows the one it
/// controls. Everything runs on the main thread.</summary>
public sealed class PlaybackLink
{
    // Three looks at the device list without the other device, or without music there.
    private const double GoneSeconds = 8;
    private static readonly TimeSpan SaveAfter = TimeSpan.FromSeconds(2);
    private readonly MusicSession session;
    private readonly MusicPlayer player;
    private readonly PlaybackDevicePoll devices;
    private readonly PlaybackBell bell;
    private readonly PhoneVolume? phone;
    private long? stoppedAt, missingSince;
    private long saves;
    private (string Device, long? Revision) mirrored;
    private string followed = "";
    private FamilyHubApi? withoutQueues;
    private bool mirroring;

    /// <param name="phone">On a phone that lets the app set its volume.</param>
    public PlaybackLink(MusicSession session, MusicPlayer player, PlaybackConnection connection, PlaybackDevicePoll devices, PlaybackBell bell, PhoneVolume? phone = null)
    {
        this.session = session; this.player = player; this.devices = devices; this.bell = bell; this.phone = phone;
        player.ResumeRemoteHere = from => connection.ChooseAsync(from, session.DeviceId, startPlaying: true);
        session.PlaybackCheckInRequested += () => MainThread.InvokeOnMainThreadAsync(() => CheckInAsync(force: true));
        session.RemoteControlReceived += control =>
        {
            var activation = session.PlaybackActivation; var api = session.Api;
            Later(() => activation != session.PlaybackActivation || !ReferenceEquals(api, session.Api) ? Task.CompletedTask : CarryOutAsync(control));
        };
        session.PlaybackHandedOver += handover =>
        {
            var activation = session.PlaybackActivation;
            if (session.Api is { } api) Later(() => connection.ReceiveAsync(handover, api, activation));
        };
    }

    // After the check-in that brought it, as a turn of its own.
    private static void Later(Func<Task> action) => _ = MainThread.InvokeOnMainThreadAsync(async () => { await Task.Yield(); await action(); });

    /// <summary>Reports what plays here, and collects what other devices sent.</summary>
    public Task CheckInAsync(bool background = true, bool force = false)
    {
        double? volume = MusicPlayer.KeepsOwnVolume ? phone?.Level : player.Volume;
        if (player.ReportingHandoff is { } loaded)
            return session.ReportPlaybackActivityAsync(loaded.Deck.Playing, loaded.Deck.Position, background: background,
                status: loaded.Deck.Opening ? "buffering" : loaded.Deck.Playing ? "playing" : "paused", duration: loaded.Deck.Duration,
                track: loaded.Track, queue: loaded.Queue, queueIndex: loaded.Index, force: force,
                shuffle: loaded.State.Shuffle, repeatMode: loaded.State.RepeatMode, autoplay: loaded.State.Autoplay, radio: loaded.State.Radio, queued: loaded.Queued, volume: volume);
        // A phone that pauses in the background says so once before it goes quiet.
        if (!Reachable && !(session.OwesReport && !player.PlaybackRequested) || player.Seeking && !force) return Task.CompletedTask;
        // Stopped from another device: the song and its list stay here, and nothing counts as playing until this device is used again.
        if (stoppedAt is { } revision && (player.PlaybackRequested || session.HandoffPending || player.UserPlaybackRevision != revision)) stoppedAt = null;
        var local = !player.RemoteActive && !player.FollowingHost && stoppedAt is null;
        var track = local ? player.Current : null;
        var playing = !player.RemoteActive && player.Playing;
        var status = !player.PlaybackRequested ? "paused" : player.Preparing || !playing ? "buffering" : "playing";
        var duration = player.Duration > 0 ? player.Duration : track?.Duration;
        if (duration is not (> 0 and <= 86400)) duration = null;
        return session.ReportPlaybackActivityAsync(playing, track is null ? null : player.Position, player.FollowingHost, player.RemoteDeviceId, background,
            status, track is null ? null : duration, track, local ? player.QueueSnapshot : [], local ? player.QueueIndex : -1, force,
            local ? player.Shuffle : null, local ? player.RepeatMode : null, local ? player.Autoplay : null, local && player.QueueIdentity.Radio,
            local ? player.QueuedSongs : null, volume);
    }

    /// <summary>A phone whose app is in the background and plays nothing neither reports nor listens, except for a while after another
    /// device paused it. A computer always does: music can be sent to it.</summary>
    public bool Reachable => session.UiActive || player.Playing || session.HandoffPending || session.StaysReachable;

    /// <summary>After any change here: listens for presses while this device can be reached, and follows the device it controls.</summary>
    public void Update()
    {
        // It plays again: the pause that another device sent earlier no longer counts.
        if (player.PlaybackRequested) session.AwaitPlay(0);
        bell.Listen(Reachable);
        if (player.RemoteActive && session.UiActive)
        {
            devices.Watch(FollowRemote);
            if (followed != player.RemoteDeviceId) { followed = player.RemoteDeviceId; devices.Hurry(); }
        }
        else { devices.Unwatch(FollowRemote); missingSince = null; mirrored = default; followed = ""; }
    }

    private async Task CarryOutAsync(PlaybackControl control)
    {
        // Nobody waits for this: an escaping error (a 404 for the next song) would end the app.
        try
        {
            if (control.TrackIds.Any(id => id.StartsWith("local-", StringComparison.Ordinal) && session.ResolveRecording(id) is null))
                await session.RefreshAsync(background: true);
            // Before the music pauses, so that this device goes on listening for Play. After Stop it only reports that.
            if (control.Action is "pause" or "stop" && player.PlaybackRequested) session.AwaitPlay();
            if (control.Volume is { } level && MusicPlayer.KeepsOwnVolume) phone?.Set(level);
            await player.ApplyRemoteControlAsync(control);
            if (control.Action == "stop" && !player.PlaybackRequested) stoppedAt = player.UserPlaybackRevision;
            if (control.Action is "volume" or "shuffle" or "repeat") _ = SaveSoonAsync();
            // The other device shows the new state as soon as it is reported.
            if (control.Action is "volume" or "shuffle" or "repeat" or "stop") await CheckInAsync(force: true);
            if (control.Action == "stop") session.AwaitPlay(0);
        }
        catch (Exception error) when (error is InvalidOperationException or IOException) { }
        catch (Exception) { session.SetMessage("The next song could not start. Choose a song from the queue.", "error"); }
    }

    // A volume that is being dragged on the other device is saved once, when it rests.
    private async Task SaveSoonAsync()
    {
        var save = ++saves;
        await Task.Delay(SaveAfter);
        if (save == saves) await player.SavePreferencesAsync();
    }

    // While this device's music plays elsewhere, mirror that device's song, position, modes and list.
    private void FollowRemote(List<PlaybackDevice> rows)
    {
        if (!player.RemoteActive || session.HandoffPending) return;
        var device = rows.FirstOrDefault(d => d.Id == player.RemoteDeviceId);
        if (device?.Track is null)
        {
            // It has not reported the music it was just given; its buttons work already.
            if (device is not null) player.MeetRemote(device);
            missingSince ??= Stopwatch.GetTimestamp();
            if (Stopwatch.GetElapsedTime(missingSince.Value).TotalSeconds >= GoneSeconds) player.LeaveRemote();
            return;
        }
        missingSince = null;
        player.FollowRemote(device);
        if (mirrored != (device.Id, device.QueueRevision)) _ = MirrorQueueAsync(device.Id);
    }

    private async Task MirrorQueueAsync(string device)
    {
        if (mirroring || session.Api is not { } api || ReferenceEquals(api, withoutQueues)) return;
        mirroring = true;
        try
        {
            var there = await api.GetDeviceQueueAsync(device);
            if (player.RemoteDeviceId != device || !ReferenceEquals(api, session.Api)) return;
            mirrored = (device, there.Revision);
            if (there.Queue is { } queue) player.MirrorQueue(queue);
        }
        // An older server does not show the lists of other devices.
        catch (FamilyHubApiException error) when (error.StatusCode == 404) { withoutQueues = api; }
        catch (Exception error) when (error is HttpRequestException or FamilyHubApiException or OperationCanceledException or ObjectDisposedException
            or InvalidDataException or System.Text.Json.JsonException) { }
        finally { mirroring = false; }
    }
}
