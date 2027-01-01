using CommunityToolkit.Maui.Views;
using FamilyHub.Client.Core;
using System.Diagnostics;

namespace FamilyHub.App.Services;

public sealed partial class MusicPlayer(MusicSession session)
{
    private IAudioDeck? deck, standby;
    private readonly HashSet<MusicTrack> manualQueue = new(ReferenceEqualityComparer.Instance);
    private long requestVersion;
    private long? streamRecoveryVersion;
    private static readonly int[] streamRetryDelays = [1000, 3000, 8000];
    private static readonly int[] playbackOpenRetryDelays = [500, 1500, 3000];
    private double volume = 1, blendGain, listenedSeconds, lastListeningPosition;
    private double outgoingVolume, incomingVolume;
    private bool listenRecorded, eventFinalized;
    private bool lastSamplePlaying;
    private long lastListeningSample;
    private DateTimeOffset? eventStarted, incomingStarted;
    private string incomingOwner = "";
    private string eventOwner = "", eventSource = "library", queueSource = "library";

    private string? attemptedNext;
    private bool nextChosen;
    private long retryUpcomingAt;
    private double? resumePosition;
    private bool resumeStartPending;
    private long? resumeWaitTraced;
    private MusicTrack? preparedTrack;
    private long lastProgressNotice;
    private (bool Playing, bool Opening, bool Requested, double Duration) lastDeckTransport;
    private long lastHostControl = -1, lastDriftSeek;
    private double filteredDrift;
    private int largeDriftSamples, driftDirection;
    private bool waitingForNext;
    internal DateTime waitingSince;
    // Next was pressed on the last song, at this point; a later play, pause or seek takes the wish back.
    private long? nextWanted;
    private long upcomingReplacementRevision;
    private int syncSeeks;
    private bool uiActive = true;
    public bool UiActive
    {
        get => uiActive;
        set
        {
            if (uiActive == value) return;
            uiActive = value;
            if (deck is { } owner && !RemoteActive && (PlaybackRequested || owner.Playing))
                TracePlayback(owner, value ? "foreground" : "background", TracePosition(owner), PlaybackStateLabel(owner));
        }
    }
    public event Action? Changed;
    /// <summary>Every position a deck reports, about once a second, also while the app is not on screen.</summary>
    internal event Action? Ticked;
    public MusicTrack? Current { get; private set; }
    public IReadOnlyList<MusicTrack> QueueSnapshot => queueSnapshot ??= queue.ToArray();
    public double Volume => volume;
    private string repeatMode = "off";
    public string RepeatMode
    {
        get => repeatMode;
        set
        {
            if (value is not ("off" or "all" or "one")) throw new ArgumentException("Choose repeat off, all or one.");
            if (repeatMode == value) return;
            RequirePlaybackControl(); repeatMode = value;
            if (value != "off") DropSimilar();
            if (!blending) CancelUpcoming();
            Changed?.Invoke(); if (Playing) WarmNext();
        }
    }
    public bool AutoDj { get; set; } = true;
    /// <summary>Crossfade length in seconds while AutoDj is on (the "Crossfade songs" setting).</summary>
    public double CrossfadeSeconds { get; set; } = CrossfadeEnvelope.Seconds;
    internal (MusicTrack? Track, double Position, double Duration, bool Playing, bool Preparing, bool CanSeek) NotificationPlayback =>
        RemoteActive ? default : ShowingIncoming && standby is { } incoming
            ? (preparedTrack, incoming.Position, incoming.Duration, incoming.Playing, PlaybackRequested && incoming.Opening, false)
            : (Current, Position, Duration, Playing, PlaybackRequested && Preparing, CanSeek);
#if ANDROID
    private (long Version, PlayAction? Action) openingAttempt;

    internal bool KeepPlaybackAwake => !RemoteActive && PlaybackRequested &&
        (Playing || Preparing || warming || Seeking || resumeStartPending || blending && standby?.Playing == true
            || sourceReady && deck is MauiAudioDeck { ReachedEnd: true });

    internal void TraceScreen(bool screenOn)
    {
        if (RemoteActive || !PlaybackRequested) return;
        var stage = screenOn ? "screen_on" : "screen_off";
        var owner = ShowingIncoming ? standby : deck;
        if (preparing && openingAttempt.Version == requestVersion && openingAttempt.Action is { } action)
            session.RecordPlaybackObservation(action.Id, stage, Position, null);
        else if (owner is not null)
            TracePlayback(owner, stage, owner.Position);
    }
#endif
    public double FadeDuration => CrossfadeEnvelope.Duration(Duration, CrossfadeSeconds);
    private bool followingHost;
    public bool FollowingHost
    {
        get => followingHost;
        set
        {
            if (followingHost == value) return;
            FinishListening("stopped"); FinishIncomingListening("stopped"); followingHost = value;
            eventStarted = null; eventFinalized = true;
        }
    }
    private long remoteAt;
    private long? remotePauseRequestedAt;
    private double remoteValidFor = PlaybackDevice.OnlineSeconds, remoteDuration;

    public event Action? SeekBarVisibilityChanged;
    private bool remoteTogglePending;
    public bool PlaybackRequested { get; private set; }
    public bool Preparing => preparing || streamRecoveryVersion == requestVersion || sourceReady && deck?.Opening == true;
    public bool Playing => deck?.Playing ?? false;
    public double Position => (!sourceReady || resumeStartPending) && resumePosition is { } saved
        ? RemoteActive && RemotePlaying ? Math.Min(saved + Math.Min(remoteValidFor, System.Diagnostics.Stopwatch.GetElapsedTime(remoteAt).TotalSeconds),
            remoteDuration > 0 ? remoteDuration : Current?.Duration is > 0 and var length ? length : double.MaxValue) : saved
        : sourceReady ? deck?.Position ?? 0 : 0;
    // A preview plays while the server still writes it, so the deck knows only the length written so far.
    public double Duration => RemoteActive && remoteDuration > 0 ? remoteDuration : preparing || !sourceReady || deck?.Opening == true ? Current?.Duration ?? 0
        : Current?.PlaybackVersion is "preview-hls" or "preview-source" ? Math.Max(deck?.Duration ?? 0, Current.Duration) : deck?.Duration ?? 0;
    private long? seekingVersion;
    public bool Seeking => seekingVersion == requestVersion;
    public bool CanSeek => (sourceReady || resumePosition is not null) && !Preparing && !Seeking && Duration > 0;
#if DEBUG
    internal object PlaybackState() => new
    {
        current = Current?.Id, position = Position, duration = Duration, playing = Playing,
        preparing = Preparing, crossfading = blending, gain = blendGain,
        next = preparedTrack?.Id, nextPosition = standby?.Position ?? 0,
        nextPlaying = standby?.Playing ?? false, nextReady = IncomingReady,
        outgoingVolume = deck?.Volume ?? 0, incomingVolume = standby?.Volume ?? 0,
        queueIndex = index, queueCount = queue.Count, queue = queue.Select(t => new { id = t.Id, title = t.Title }).ToArray(),
        playbackRate = deck?.PlaybackRate ?? 1, syncSeeks, filteredDrift
    };
#endif

    public void Attach(MediaElement element, MediaElement? nextElement = null)
    {
#if WINDOWS
        AttachDecks(new WindowsAudioPlayer(), nextElement is null ? null : new WindowsAudioPlayer());
#else
        AttachDecks(new MauiAudioDeck(element), nextElement is null ? null : new MauiAudioDeck(nextElement));
#endif
    }
    internal void AttachDecks(IAudioDeck primary, IAudioDeck? secondary)
    {
        deck = primary; standby = secondary;
        Bind(primary); if (secondary is not null) Bind(secondary);
        ApplyVolumes();
    }
    private void Bind(IAudioDeck owner)
    {
#if !WINDOWS
        if (owner is MauiAudioDeck diagnostics)
            diagnostics.DiagnosticObserved += (stage, position, reason) =>
            {
                if (!ReferenceEquals(deck, owner) || RemoteActive || stage == "native_paused" && !PlaybackRequested) return;
                // MediaElement can reset its position before raising Failed.
                if (stage == "native_error" && sourceReady && double.IsFinite(position))
                    lastListeningPosition = Math.Max(lastListeningPosition, position);
                TracePlayback(owner, stage, position, reason);
            };
#endif
        owner.Changed += () =>
        {
            if (ReferenceEquals(deck, owner))
            {
                if (RemoteActive) return;
                if (!preparing && sourceReady && !blending && !resumeStartPending)
                {
                    // Native transport play changes the deck directly; app and remote actions set intent first.
                    if (!PlaybackRequested && owner.PlaybackRequested && !FollowingHost)
                    {
                        session.MarkLocalPlayback();
                        var action = BeginPlayback();
                        RememberPlaybackAttempt(action, Current);
                        playActions[owner] = action;
                        _ = WatchPlaybackStartAsync(owner, action, requestVersion);
                    }
                    if (PlaybackRequested && !owner.PlaybackRequested && downloadingUpcoming) CancelUpcoming(preserveChoice: true);
                    PlaybackRequested = owner.PlaybackRequested;
                }
                if (sourceReady)
                {
                    TraceTransport(owner);
                    ObservePlayback(owner, audible: !blending || blendGain < 1);
                }
                _ = ApplyResumePositionAsync();
                RecordListening();
#if !WINDOWS
                if (owner is MauiAudioDeck mobile) mobile.FastPositionWindow = Autoplay && AutoDj && PlaybackRequested && !FollowingHost && RepeatMode != "one"
                    && !blending && preparedTrack is not null && !incomingFailed && Current?.PlaybackVersion != "preview-hls"
                    && preparedTrack.PlaybackVersion != "preview-hls" && FadeDuration > 0 ? FadeDuration + 2 : 0;
#endif
                var transport = (owner.Playing, owner.Opening, owner.PlaybackRequested, owner.Duration);
                if (transport != lastDeckTransport || UiActive && Environment.TickCount64 - lastProgressNotice >= 1000)
                { lastDeckTransport = transport; lastProgressNotice = Environment.TickCount64; Changed?.Invoke(); }
                if (!preparing && sourceReady && Playing) { WarmNext(); TryBlend(); }
                Ticked?.Invoke();
            }
            else if (ReferenceEquals(standby, owner))
            {
                if (!warming && !owner.Opening) FinishWarmup();
                if (blending) ObservePlayback(owner, audible: blendGain > 0);
                if (blending && owner.Playing && incomingStarted is null && !FollowingHost && !session.PlaybackPreferences.ListeningHistoryPaused)
                { incomingStarted = DateTimeOffset.UtcNow; incomingOwner = session.HistoryOwner; }
                TryBlend();
                Ticked?.Invoke();
            }
        };
        owner.Ended += () =>
        {
            if (ReferenceEquals(ReportingHandoff?.Deck, owner)) { handoffTrackEnded = true; return; }
            if (!ReferenceEquals(deck, owner) || preparing || blending || !sourceReady || !PlaybackRequested) return;
            if (streamedDecks.ContainsKey(owner) && Current?.Duration is > 0 and var expectedDuration
                && TracePosition(owner) < expectedDuration - Math.Clamp(expectedDuration * .05, 3, 10))
            {
                TracePlayback(owner, "early_end", TracePosition(owner));
                HandleDeckFailure(owner);
                return;
            }
            _ = AdvanceAfterEndAsync();
        };
        owner.Failed += _ =>
        {
            if (ReferenceEquals(deck, owner) && !RemoteActive)
                TracePlayback(owner, "player_error", TracePosition(owner));
            HandleDeckFailure(owner);
        };
    }

    private readonly Dictionary<IAudioDeck, string> streamedDecks = [];

    private int PreparedIndex => preparedTrack is null ? -1 : queue.FindIndex(index + 1, t => ReferenceEquals(t, preparedTrack));

    public string AudioOutputId { get; private set; } = "";
    public Task SetAudioOutputAsync(string id) => MainThread.InvokeOnMainThreadAsync(async () =>
    {
        if (deck is not null) await deck.SetOutputAsync(id);
        if (standby is not null) await standby.SetOutputAsync(id);
        AudioOutputId = id; Changed?.Invoke();
    });
    private bool receivingHandoff, handoffTrackEnded;

    public Task StopAsync() => MainThread.InvokeOnMainThreadAsync(() =>
    {
        UserPlaybackRevision++; waitingForNext = false;
        FinishListening("stopped"); FinishIncomingListening("stopped");
        ++requestVersion; preparation?.Cancel(); preparation = null;
        preparing = false; sourceReady = false; PlaybackRequested = false; resumeStartPending = false;
        CancelUpcoming(); deck?.Stop(); session.PinPlayback(null); session.PinPreparingPlayback(null);
        resumePosition = null; Current = null; partialRestore = null; queueSnapshot = null; queue.Clear(); manualQueue.Clear(); QueueIdentity = new(); index = -1; Changed?.Invoke();
    });
}
