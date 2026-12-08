using CommunityToolkit.Maui.Views;
using FamilyHub.Client.Core;
using System.Diagnostics;

namespace FamilyHub.App.Services;

public sealed partial class MusicPlayer
{
    private readonly Dictionary<IAudioDeck, PlayAction> playActions = [];

    private sealed class PlayAction(long started)
    {
        public readonly string Id = Guid.NewGuid().ToString("N");
        public readonly long Started = started;
        public readonly HashSet<string> Stages = [];
        public bool Fallback;
        public bool Progressed;
        public bool Audible;
        public bool Identified;
        public double? Position;
        public long PositionAt;
        public long LastCheckpointAt;
        public bool WasBuffering;
        public bool UnexpectedPause;
        public int StreamRetries;
    }

    public static long PlaybackTimestamp() => Stopwatch.GetTimestamp();

    private void Report(PlayAction? action, string stage, string? reason = null)
    {
        if (action is not null && action.Stages.Add(stage))
            session.ReportPlaybackStage(action.Id, stage, stage == "play" ? 0 : (long)Stopwatch.GetElapsedTime(action.Started).TotalMilliseconds, reason);
    }

    private PlayAction BeginPlayback(long? requestedAt = null)
    {
        var action = new PlayAction(requestedAt ?? PlaybackTimestamp());
        Report(action, "play");
        return action;
    }

    private void RememberPlaybackAttempt(PlayAction? action, MusicTrack? track)
    {
        if (action is null || action.Identified || track is null) return;
        action.Identified = true;
        session.RememberPlaybackAttempt(action.Id, track, DateTimeOffset.UtcNow - Stopwatch.GetElapsedTime(action.Started));
    }

    private void ObservePlayback(IAudioDeck owner, bool audible)
    {
        if (!playActions.TryGetValue(owner, out var action)) return;
        if (!owner.Opening && owner.Duration > 0) Report(action, action.Fallback ? "fallback_ready" : "ready");
        if (!owner.PlaybackRequested || !owner.Playing || owner.Opening || Seeking || resumeStartPending)
        {
            action.Position = null;
            return;
        }
        Report(action, action.Fallback ? "fallback_playing" : "playing");
        var position = owner.Position;
        if (!double.IsFinite(position)) { action.Position = null; return; }
        audible &= owner.Volume > 0;
        var sampledAt = PlaybackTimestamp();
        var delta = position - (action.Position ?? position);
        // Stream opening and decoder resets can jump the media clock by a segment.
        if (delta is > .05 and < 3 && delta <= Stopwatch.GetElapsedTime(action.PositionAt, sampledAt).TotalSeconds + .5)
        {
            action.Progressed = true;
            if (audible && action.Audible)
                Report(action, action.Fallback ? "fallback_position_advanced" : "position_advanced");
        }
        if (action.Position is null || delta < 0 || delta > .05 || audible != action.Audible)
        {
            action.Position = position;
            action.PositionAt = sampledAt;
        }
        action.Audible = audible;
    }

    private void FinishListening(string outcome)
    {
        RecordListening();
        if (!eventFinalized && !FollowingHost && !RemoteActive && Current is { } track && eventStarted is { } started)
            session.QueueListeningEvent(track, started, listenedSeconds, Duration > 0 ? Duration : track.Duration,
                Position, outcome, eventSource, eventOwner);
        eventFinalized = true; eventStarted = null;
    }

    private void FinishIncomingListening(string outcome)
    {
        if (incomingStarted is { } started && !FollowingHost && standby is { } audible && preparedTrack is { } track)
            session.QueueListeningEvent(track, started, audible.Position, audible.Duration, audible.Position, outcome,
                manualQueue.Contains(track) ? "queue" : queueSource == "search" ? "auto_dj" : queueSource, incomingOwner);
        incomingStarted = null;
    }

    internal bool PlaybackInterrupted => PlaybackRequested && sourceReady && !Playing && !Preparing && !Seeking
        && !resumeStartPending && lastListeningPosition > 0 && deck is { } owner && !AtTrackEnd(owner, TracePosition(owner));

    private double TracePosition(IAudioDeck owner)
    {
        var nativePosition = owner.SeekPosition;
        return Math.Max(Math.Max(double.IsFinite(nativePosition) ? nativePosition : 0, owner.Position), lastListeningPosition);
    }

    private bool AtTrackEnd(IAudioDeck owner, double position)
    {
        var duration = Math.Max(owner.Duration, Current?.Duration ?? 0);
        return duration > 0 && position >= duration - Math.Min(.5, duration * .05);
    }

    private static string PlaybackStateLabel(IAudioDeck owner) => owner.Opening ? "Buffering" : owner.Playing ? "Playing" : "Paused";

    private void TracePlayback(IAudioDeck owner, string stage, double position, string? reason = null)
    {
        if (playActions.TryGetValue(owner, out var action))
            session.RecordPlaybackObservation(action.Id, stage, position, reason);
    }

    internal void TraceNotification(string stage, MusicTrack track, double position, string? reason = null)
    {
        var owner = ShowingIncoming ? standby : deck;
        if (owner is not null && track.Id == NotificationPlayback.Track?.Id)
            TracePlayback(owner, stage, position, reason);
    }

    private void TraceTransport(IAudioDeck owner)
    {
        if (!PlaybackRequested || Seeking || resumeStartPending || !playActions.TryGetValue(owner, out var action)) return;
        var position = TracePosition(owner);
        if (owner.Opening && !action.WasBuffering)
            TracePlayback(owner, "buffering", position);
        if (!owner.Opening && action.WasBuffering && owner.Playing)
            TracePlayback(owner, "buffer_recovered", position);
        action.WasBuffering = owner.Opening;
        var started = action.Stages.Contains("position_advanced") || action.Stages.Contains("fallback_position_advanced");
        var interrupted = started && !owner.Opening && !owner.Playing && !AtTrackEnd(owner, position);
        if (interrupted && !action.UnexpectedPause)
            TracePlayback(owner, "unexpected_pause", position);
        action.UnexpectedPause = interrupted;
        var now = Environment.TickCount64;
        if (owner.Playing && now - action.LastCheckpointAt >= 5000)
        {
            action.LastCheckpointAt = now;
            TracePlayback(owner, "checkpoint", position, uiActive ? "Playing in app" : "Playing in background");
        }
    }

    private void RecordListening()
    {
        var position = Position;
        var elapsed = position - lastListeningPosition;
        // A native source can reset its position before reporting that it stopped.
        if (sourceReady && position > 0) lastListeningPosition = position;
        var now = Environment.TickCount64;
        var sampleSeconds = (now - lastListeningSample) / 1000d;
        lastListeningSample = now;
        var wasPlaying = lastSamplePlaying;
        lastSamplePlaying = sourceReady && Playing && !Seeking;
        if (FollowingHost || RemoteActive || session.PlaybackPreferences.ListeningHistoryPaused)
        {
            eventStarted = null;
            listenedSeconds = 0;
            lastSamplePlaying = false;
            return;
        }
        if (eventStarted is not null && eventOwner != session.HistoryOwner)
        {
            eventStarted = null;
            listenedSeconds = 0;
            elapsed = 0;
        }
        if (sourceReady && Playing && !eventFinalized && eventStarted is null)
        { eventStarted = DateTimeOffset.UtcNow; eventOwner = session.HistoryOwner; }
        if (eventStarted is not null && sourceReady && !Seeking && (Playing || wasPlaying)
            && elapsed > 0 && (elapsed < 5 || elapsed <= sampleSeconds + 2)) listenedSeconds += elapsed;
        if (!listenRecorded && sourceReady && Playing && Current is { } track && listenedSeconds >= Math.Min(30, Duration > 0 ? Duration / 2 : 30))
        { session.RecordListen(track); listenRecorded = true; }
    }

    private async Task WatchPlaybackStartAsync(IAudioDeck owner, PlayAction action, long version)
    {
        await Task.Delay(TimeSpan.FromSeconds(12));
        if (requestVersion == version && playActions.GetValueOrDefault(owner) == action && PlaybackRequested
            && ReferenceEquals(deck, owner) && !action.Progressed)
            HandleDeckFailure(owner);
    }
}
