using CommunityToolkit.Maui.Views;
using FamilyHub.Client.Core;
using System.Diagnostics;

namespace FamilyHub.App.Services;

public sealed partial class MusicPlayer
{
    /// <summary>The device this profile's playback was sent to from here; empty while playing here.</summary>
    public string RemoteDeviceName { get; private set; } = "";

    public string RemoteDeviceId { get; private set; } = "";

    public bool RemoteActive => RemoteDeviceId.Length > 0;

    /// <summary>True while the "playing on another device" bar stands in for this device's own player bar.</summary>
    public bool RemotePeek { get; private set; }

    /// <summary>The device that bar stands for: songs queued meanwhile go to it.</summary>
    public PlaybackDevice? PeekDevice { get; private set; }

    public void SetRemotePeek(PlaybackDevice? device)
    {
        PeekDevice = device;
        if (RemotePeek == device is not null) return;
        RemotePeek = device is not null; Changed?.Invoke();
    }

    /// <summary>Whether the device this profile's music was sent to is playing (as last reported).</summary>
    public bool RemotePlaying { get; private set; }
    /// <summary>The other device's song as it reported it. This device's queue may not hold it, so the bar names it from here.</summary>
    public PlaybackDeviceTrack? RemoteTrack { get; private set; }
    /// <summary>The device this one controls, as last seen, with what was chosen for it here. Null until its first report.</summary>
    public PlaybackDevice? RemoteDevice { get; private set; }

    // Remote mode: this device's copy of the queue follows the other device; resumePosition holds
    // its position, and the transport buttons send actions there instead of playing here.
    public void EnterRemote(string deviceId, string name, double position, bool playing)
    {
        if (FollowingHost) return;
        FinishListening("stopped");
        RemoteDevice = null;
        RemoteDeviceId = deviceId; RemoteDeviceName = name; RemotePlaying = playing; remoteAt = System.Diagnostics.Stopwatch.GetTimestamp();
        remotePauseRequestedAt = null;
        remoteValidFor = PlaybackDevice.OnlineSeconds; remoteDuration = 0;
        ++requestVersion; preparation?.Cancel(); preparation = null;
        preparing = false; PlaybackRequested = false; sourceReady = false; resumeStartPending = false;
        CancelUpcoming();
        if (deck is not null) { deck.TransportEnabled = false; deck.SetPlaying(false); }
        session.PinPreparingPlayback(null);
        resumePosition = Math.Max(0, position); ControlRevision++;
        Changed?.Invoke();
    }

    /// <summary>The other device before its first report of this music: it goes on with the modes it was given here.</summary>
    internal void MeetRemote(PlaybackDevice device)
    {
        if (!RemoteActive || RemoteDevice is not null || device.Id != RemoteDeviceId) return;
        RemoteDevice = device with { Shuffle = Shuffle, RepeatMode = repeatMode };
        Changed?.Invoke();
    }

    /// <summary>Follows the other device's song, position and modes. This device's copy of the list goes on with the same modes.</summary>
    public void FollowRemote(PlaybackDevice device)
    {
        if (!RemoteActive || device.Id != RemoteDeviceId) return;
        RemoteDevice = device;
        Shuffle = device.Shuffle ?? Shuffle; repeatMode = device.RepeatMode ?? repeatMode;
        ApplyRemoteState(device.Track?.Id ?? "", device.IsPlaying, device.PositionAt(0), device.Age, device.Duration, device.Track);
        // A song that still loads there stands still.
        if (device.Loading) remoteValidFor = 0;
    }

    /// <summary>Takes the list of the device this one controls: the queue page and the next song are the ones that play there.</summary>
    internal void MirrorQueue(PlaybackResume state)
    {
        if (!RemoteActive || !state.IsValid) return;
        var (songs, queued, _) = SongsOf(state, session.Library.Concat(session.Downloads));
        if (!songs.Select(t => t.Id).SequenceEqual(queue.Select(t => t.Id)) || queued.Count != queue.Skip(state.Index + 1).Count(manualQueue.Contains))
        {
            queueSnapshot = null; queue.Clear(); queue.AddRange(songs); order = songs.Where(t => !queued.Contains(t)).ToList();
            manualQueue.Clear(); manualQueue.UnionWith(queued);
            partialRestore = null; QueueIdentity = new() { Radio = state.Radio };
        }
        Autoplay = state.Autoplay ?? Autoplay;
        index = state.Index; Current = queue[index];
        Changed?.Invoke();
    }

    public void ApplyRemoteState(string trackId, bool playing, double? position, double age = 0, double? duration = null, PlaybackDeviceTrack? track = null)
    {
        if (!RemoteActive) return;
        if (track is { Title.Length: > 0 }) RemoteTrack = track;
        // The first poll can still report playback from before the phone handles its queued pause.
        if (playing && remotePauseRequestedAt is { } pausedAt &&
            System.Diagnostics.Stopwatch.GetElapsedTime(pausedAt).TotalSeconds < PlaybackDevice.OnlineSeconds)
            return;
        remotePauseRequestedAt = null;
        var at = trackId != Current?.Id && trackId.Length > 0 ? queue.FindIndex(t => t.Id == trackId) : -1;
        if (at >= 0 && at != index) { index = at; Current = queue[at]; }
        resumePosition = position is { } seconds ? Math.Max(0, seconds) : Position;
        remoteAt = System.Diagnostics.Stopwatch.GetTimestamp();
        remoteValidFor = Math.Max(0, PlaybackDevice.OnlineSeconds - age); remoteDuration = duration ?? 0;
        RemotePlaying = playing && remoteValidFor > 0;
        Changed?.Invoke();
    }

    /// <summary>Redraws the position while the other device plays (MainPage calls it twice a second).</summary>
    public event Action? RemotePositionChanged;

    public bool SeekBarVisible { get; private set; }

    public void SetSeekBarVisible(bool visible)
    {
        if (SeekBarVisible == visible) return;
        SeekBarVisible = visible; SeekBarVisibilityChanged?.Invoke();
    }

    public void RemoteTick() { if (RemoteActive && RemotePlaying) RemotePositionChanged?.Invoke(); }

    /// <summary>Ends remote mode; the queue stays at the other device's song and position.</summary>
    public void LeaveRemote()
    {
        if (!RemoteActive) return;
        resumePosition = Position;
        ForgetRemote();
        Changed?.Invoke();
    }

    private void ForgetRemote()
    {
        RemoteDeviceId = RemoteDeviceName = ""; RemotePlaying = false; RemoteTrack = null; RemoteDevice = null;
    }

    private async Task SendRemoteAsync(string action, double? position = null)
    {
        var target = RemoteDeviceId;
        if (session.Api is null || target.Length == 0) return;
        try { await session.ControlPlaybackAsync(target, action, position); }
        catch (Exception error) when (error is HttpRequestException or FamilyHubApiException or OperationCanceledException)
        { await MainThread.InvokeOnMainThreadAsync(LeaveRemote); }
    }

    internal Func<string, Task<string?>>? ResumeRemoteHere { get; set; }

    private async Task RemoteToggleAsync()
    {
        if (remoteTogglePending || session.Api is null) return;
        remoteTogglePending = true;
        var target = RemoteDeviceId;
        try
        {
            if (!RemotePlaying)
            {
                if (ResumeRemoteHere is { } resume && await resume(target) is { } error)
                    session.SetMessage(error, "error");
                return;
            }
            await session.ControlPlaybackAsync(target, "pause");
            if (RemoteDeviceId != target) return;
            remotePauseRequestedAt = System.Diagnostics.Stopwatch.GetTimestamp();
            resumePosition = Position; RemotePlaying = false; Changed?.Invoke();
        }
        catch (Exception error) when (error is HttpRequestException or FamilyHubApiException or OperationCanceledException)
        { session.SetMessage("Playback could not pause. Check that the other device is online and try again.", "error"); }
        finally { remoteTogglePending = false; }
    }

    public Task PauseLocallyAsync(bool background = true) => MainThread.InvokeOnMainThreadAsync(() =>
    {
        if (!background) UserPlaybackRevision++;
        PlaybackRequested = false; deck?.SetPlaying(false); standby?.SetPlaying(false);
        if (blending || downloadingUpcoming) CancelUpcoming();
        Changed?.Invoke();
    });

    public Task SynchronizeHostAsync(IReadOnlyList<MusicTrack> tracks, int targetIndex, double position, bool playing, bool autoDj, bool hostBlending,
        double fadePosition = 0, double fadeElapsed = 0, double fadeDuration = 6, long controlRevision = 0) =>
        MainThread.InvokeOnMainThreadAsync(async () =>
        {
            if (!FollowingHost || deck is null) return;
            AutoDj = autoDj;
            if ((blending && targetIndex == blendTarget) ||
                (hostBlending && index == targetIndex + 1 && index < tracks.Count && Current?.Id == tracks[index].Id))
            {
                deck.PlaybackRate = 1; if (standby is not null) standby.PlaybackRate = 1;
                // Polls can straddle the end of a fade; never jump back to its outgoing song.
                PlaybackRequested = playing; deck.SetPlaying(playing); if (blending) standby?.SetPlaying(playing);
                return;
            }
            if (Current?.Id != tracks[targetIndex].Id || index != targetIndex)
            {
                // Prepare silently, then use a fresh host position on the next poll.
                await PlayCoreAsync(tracks[targetIndex], tracks, targetIndex, false, background: true);
                return;
            }
            if (Preparing || !sourceReady) return;
            if (!blending && !queue.Select(t => t.Id).SequenceEqual(tracks.Select(t => t.Id)))
            {
                CancelUpcoming(); queueSnapshot = null; queue.Clear(); queue.AddRange(tracks); manualQueue.Clear(); QueueIdentity = new();
            }
            if (!blending && !hostBlending && CanSeek)
            {
                var error = position - Position;
                var command = lastHostControl != controlRevision || playing != PlaybackRequested;
                // Pause before aligning its position, so a delayed pause never audibly rewinds.
                if (!playing) deck.SetPlaying(false);
                if (command || !playing)
                {
                    filteredDrift = 0; largeDriftSamples = 0; deck.PlaybackRate = 1;
                    if (Math.Abs(error) > .08)
                    { CancelUpcoming(); await SeekDeckAsync(Math.Clamp(position, 0, Duration)); syncSeeks++; }
                }
                else
                {
                    filteredDrift = filteredDrift * .75 + error * .25;
                    var direction = Math.Sign(error);
                    largeDriftSamples = Math.Abs(error) > 2 ? (direction == driftDirection ? largeDriftSamples + 1 : 1) : 0;
                    driftDirection = direction;
                    if (largeDriftSamples >= 3 && Environment.TickCount64 - lastDriftSeek > 10000)
                    {
                        CancelUpcoming(); await SeekDeckAsync(Math.Clamp(position, 0, Duration)); syncSeeks++;
                        lastDriftSeek = Environment.TickCount64; largeDriftSamples = 0; filteredDrift = 0;
                    }
                    deck.PlaybackRate = deck.SupportsPlaybackRate && Math.Abs(filteredDrift) > .08
                        ? 1 + Math.Clamp(filteredDrift / 10, -.015, .015) : 1;
                }
                lastHostControl = controlRevision;
            }
            else { deck.PlaybackRate = 1; if (standby is not null) standby.PlaybackRate = 1; }
            PlaybackRequested = playing;
            deck.SetPlaying(playing); if (blending) standby?.SetPlaying(playing);
            if (hostBlending && !blending && IncomingReady && playing)
            {
                await standby!.SeekAsync(fadePosition);
                _ = BlendAsync(fadeElapsed, fadeDuration);
            }
            if (playing) WarmNext();
            Changed?.Invoke();
        });

    private Task RemoteSeekAsync(double seconds)
    {
        remoteValidFor = Math.Max(0, remoteValidFor - System.Diagnostics.Stopwatch.GetElapsedTime(remoteAt).TotalSeconds);
        resumePosition = Math.Max(0, seconds); remoteAt = System.Diagnostics.Stopwatch.GetTimestamp(); Changed?.Invoke();
        return SendRemoteAsync("seek", seconds);
    }

    // The check-in reads the muted receiving deck until the server confirms the handoff.
    internal sealed record LoadedHandoff(MusicTrack Track, IReadOnlyList<MusicTrack> Queue, int Index, IAudioDeck Deck, PlaybackResume State, IReadOnlySet<MusicTrack> Queued);

    internal LoadedHandoff? ReportingHandoff { get; private set; }

    private async Task<bool> TakeOverAsync(PlaybackResume state, IEnumerable<MusicTrack> available, bool play,
        Func<Task<bool>> confirm, CancellationToken token)
    {
        if (deck is null || standby is not { } incoming || receivingHandoff) return false;
        var (tracks, queued, playable) = SongsOf(state, available);
        if (!playable) return false;
        var at = state.Index;
        var track = tracks[at];
        var action = play ? BeginPlayback() : null;
        RememberPlaybackAttempt(action, track);
        var version = requestVersion;
        receivingHandoff = true; handoffTrackEnded = false;
        CancelUpcoming();
        bool CurrentRequest() => version == requestVersion && !FollowingHost && ReferenceEquals(standby, incoming);
        try
        {
            var original = track;
            for (var attempt = 0; attempt < 2; attempt++)
            {
                var path = await PrepareFile(track, token, background: true, action: action, fallback: attempt > 0);
                if (!CurrentRequest()) return false;
                token.ThrowIfCancellationRequested();
                track = tracks[at] = session.PlaybackRecording(original, path);
                session.PinUpcomingPlayback(track.Id);
                incomingFailed = false;
                incoming.TransportEnabled = false;
                MarkStream(incoming, path);
                incoming.PlayFile(path, track.Title, track.Channel, false, background: true);
                while (CurrentRequest() && !incomingFailed && (incoming.Opening || incoming.Duration <= 0))
                    await Task.Delay(50, token);
                if (!incomingFailed || !MusicSession.IsStream(path) || attempt > 0) break;
                Report(action, "stream_failed");
                if (action is not null) action.Fallback = true;
                Report(action, "fallback");
            }
            if (!CurrentRequest() || incomingFailed) return false;
            if (action is not null) playActions[incoming] = action;
            ObservePlayback(incoming, audible: false);
            if (state.Position > 0) await incoming.SeekAsync(state.Position).WaitAsync(token);
            if (!CurrentRequest() || incomingFailed) return false;
            if (play) incoming.SetPlaying(true);
            while (CurrentRequest() && !incomingFailed && (incoming.Opening || incoming.Playing != play))
                await Task.Delay(50, token);
            if (!CurrentRequest() || incomingFailed || !double.IsFinite(incoming.Position) || Math.Abs(incoming.Position - state.Position) > 5) return false;
            ObservePlayback(incoming, audible: false);

            ReportingHandoff = new(track, tracks, at, incoming, state, queued);
            if (!await confirm() || !CurrentRequest() || incomingFailed) return false;
            FinishListening("stopped");
            ++requestVersion; preparation?.Cancel(); preparing = false;
            standby = deck; deck = incoming;
            standby.TransportEnabled = false; standby.Stop();
            ForgetRemote();
            queueSnapshot = null; queue.Clear(); queue.AddRange(tracks); order = tracks.Where(t => !queued.Contains(t)).ToList();
            manualQueue.Clear(); manualQueue.UnionWith(queued); QueueIdentity = new() { Radio = state.Radio };
            // Nothing of this device's earlier list may act on the new one: not its end, its half-finished restore, nor songs still being prepared for it.
            waitingForNext = false; partialRestore = null; UserPlaybackRevision++;
            Shuffle = state.Shuffle ?? Shuffle; repeatMode = state.RepeatMode ?? repeatMode;
            Autoplay = state.Autoplay ?? true;
            index = at; Current = track; sourceReady = true; PlaybackRequested = play;
            resumePosition = null; resumeStartPending = false; queueSource = eventSource = "other";
            eventStarted = null; eventFinalized = false; listenRecorded = false; listenedSeconds = 0; lastListeningPosition = incoming.Position;
            deck.TransportEnabled = true; ApplyVolumes();
            ObservePlayback(incoming, audible: true);
            session.PinPlayback(track.Id); session.PinPreparingPlayback(null); ControlRevision++;
            return true;
        }
        finally
        {
            ReportingHandoff = null; receivingHandoff = false;
            if (ReferenceEquals(standby, incoming))
            {
                Report(action, "failed");
                streamedDecks.Remove(incoming); playActions.Remove(incoming);
                incoming.Stop();
            }
            session.PinUpcomingPlayback(null);
            if (ReferenceEquals(deck, incoming) && handoffTrackEnded && play) _ = AdvanceAfterEndAsync();
            else { Changed?.Invoke(); if (Playing) WarmNext(); }
        }
    }

    /// <summary>The songs of a list from another device as this one knows them. An upload that only the other device knows cannot play here.</summary>
    private static (MusicTrack[] Songs, HashSet<MusicTrack> Queued, bool Playable) SongsOf(PlaybackResume state, IEnumerable<MusicTrack> available)
    {
        var recordings = available.DistinctBy(t => t.Id).ToDictionary(t => t.Id);
        var names = (state.Songs ?? []).DistinctBy(t => t.Id).ToDictionary(t => t.Id);
        var songs = state.TrackIds.Select(id => recordings.TryGetValue(id, out var recording) ? recording : Named(id, names.GetValueOrDefault(id))).ToArray();
        // Queued songs are separate entries, because the same song can be in the list as well.
        var queued = new HashSet<MusicTrack>(ReferenceEqualityComparer.Instance);
        foreach (var place in (state.Queued ?? []).Where(place => place > state.Index && place < songs.Length))
            queued.Add(songs[place] = songs[place] with { });
        return (songs, queued, state.TrackIds.All(id => recordings.ContainsKey(id) || !id.StartsWith("local-", StringComparison.Ordinal)));
    }

    private static MusicTrack Named(string id, PlaybackDeviceTrack? name) => new()
    {
        Id = id, Title = name?.Title ?? id, Channel = name?.Channel ?? "",
        Url = id.Length == 11 ? "https://www.youtube.com/watch?v=" + id : ""
    };

    private List<MusicTrack> ControlSongs(PlaybackControl control)
    {
        var names = control.Songs.DistinctBy(t => t.Id).ToDictionary(t => t.Id);
        return control.TrackIds.Select(id =>
            {
                var named = Named(id, names.GetValueOrDefault(id));
                var known = session.CurrentRecording(named);
                // An upload or a suggestion plays only when this device can look it up.
                return ReferenceEquals(known, named) && (id.StartsWith("local-", StringComparison.Ordinal) || id.Contains(':') && !names.ContainsKey(id)) ? null : known;
            }).OfType<MusicTrack>().ToList();
    }

    public Task<bool> ApplyPlaybackCommandAsync(PlaybackHandover command, IEnumerable<MusicTrack> available,
        Func<Task<bool>> confirm, CancellationToken token = default) => MainThread.InvokeOnMainThreadAsync(async () =>
    {
        if (FollowingHost) return false;
        if (command.Action == "pause" && command.DeviceId.Length == 32 && command.DeviceId != session.DeviceId)
        {
            if (RemoteDeviceId != command.DeviceId) EnterRemote(command.DeviceId, command.FromName, command.Position ?? 0, command.Playing);
            ApplyRemoteState(command.Track?.Id ?? "", command.Status is null ? command.Playing : command.Status != "paused", command.Position, duration: command.Duration, track: command.Track);
            return RemoteDeviceId == command.DeviceId;
        }
        return command is { Action: "play", Resume.IsValid: true }
            && await TakeOverAsync(command.Resume, available, command.Playing, confirm, token);
    });

    public Task ApplyRemoteControlAsync(PlaybackControl control) => MainThread.InvokeOnMainThreadAsync(async () =>
    {
        // The volume belongs to this device, whatever it plays.
        if (control.Action == "volume")
        {
            if (control.Volume is { } wanted && !KeepsOwnVolume) await SetVolumeAsync(wanted);
            return;
        }
        if (FollowingHost || RemoteActive || Current is null) return;
        switch (control.Action)
        {
            case "play": await ToggleCoreAsync(false, true); break;
            case "pause": await ToggleCoreAsync(false, false); break;
            case "next": await NextSkippingUnavailableAsync(() => NextCoreAsync(background: true)); break;
            case "previous": await PreviousAsync(background: true); break;
            case "queue": AddToQueue(ControlSongs(control), control.PlayNext); break;
            case "seek" when control.Position is { } seconds: await SeekAsync(seconds, background: true); break;
            case "shuffle" when control.Shuffle is { } on && on != Shuffle: ToggleShuffle(); break;
            case "repeat" when control.Repeat is { } mode: RepeatMode = mode; break;
            case "stop": await ToggleCoreAsync(false, false); break;
        }
    });
}
