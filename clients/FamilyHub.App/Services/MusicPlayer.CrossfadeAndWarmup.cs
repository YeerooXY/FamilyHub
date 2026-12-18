using CommunityToolkit.Maui.Views;
using FamilyHub.Client.Core;
using System.Diagnostics;

namespace FamilyHub.App.Services;

public sealed partial class MusicPlayer
{
    private CancellationTokenSource? preparation, upcomingPreparation;

    private bool preparing, sourceReady, blending, warming, incomingFailed;

    private bool downloadingUpcoming;

    private MusicTrack? failedNext, attemptedCacheNext, unavailableNext;

    private int warmupFailures;

    private double warmupRetryPosition;

    private string? standbyWarmupAction;

    public bool Crossfading => blending;

    private bool ShowingIncoming => blending && blendGain >= .5 && preparedTrack is not null && standby is not null;

    public double FadePosition => blending ? standby?.Position ?? 0 : 0;

    public double FadeElapsed => blending ? blendGain * FadeDuration : 0;

    internal void PlaybackNetworkChanged()
    {
        if (!blending && (downloadingUpcoming ? !session.CanCacheUpcoming :
            !session.CanWarmPlayback && (warming || standby is not null && streamedDecks.ContainsKey(standby))))
            CancelUpcoming(preserveChoice: true);
        else if ((session.CanWarmPlayback || session.CanCacheUpcoming) && preparedTrack is null && !warming)
        { attemptedNext = null; retryUpcomingAt = 0; }
        if (PlaybackRequested) WarmNext();
    }

    internal void UpcomingCacheSettingsChanged()
    {
        if (downloadingUpcoming) CancelUpcoming(preserveChoice: true);
        PlaybackNetworkChanged();
    }

    private bool CanDownloadUpcoming(MusicTrack track) => session.CanCacheUpcoming && session.Connected && Autoplay
        && sourceReady && !preparing && Playing && !Seeking && !FollowingHost && (track.Saved || Position >= 15);

    private void WarmNext()
    {
        KeepCurrent(); KeepAhead();
        if (receivingHandoff) return;
        if (RepeatMode == "one" || standby is null || blending || warming || !PlaybackRequested || index + 1 >= queue.Count) return;
        if (warmupFailures >= 2 || warmupFailures > 0 && Position < warmupRetryPosition) return;
        var next = index + 1;
        if (ReferenceEquals(preparedTrack, queue[next]) && !incomingFailed) return;
        var early = session.CanCacheUpcoming && !ReferenceEquals(attemptedCacheNext, queue[next])
            && CanDownloadUpcoming(session.CurrentRecording(queue[next]));
        if (!early && (Current?.PlaybackVersion is "preview-hls" or "preview-source"
            || Duration <= 0 || Duration - Position > Math.Max(30, FadeDuration + 15))) return;
        var key = requestVersion + ":" + next + ":" + queue[next].Id;
        if (!early && (attemptedNext == key || Environment.TickCount64 < retryUpcomingAt)) return;
        if (Shuffle && !preserveHandoffOrder && !FollowingHost && !nextChosen && !manualQueue.Contains(queue[next]))
        {
            var chosen = Random.Shared.Next(next, queue.Count);
            queueSnapshot = null;
            (queue[next], queue[chosen]) = (queue[chosen], queue[next]);
            key = requestVersion + ":" + next + ":" + queue[next].Id;
        }
        nextChosen = true; attemptedNext = key; warming = true;
        upcomingPreparation?.Cancel(); upcomingPreparation?.Dispose();
        var cancellation = upcomingPreparation = new CancellationTokenSource(TimeSpan.FromMinutes(10));
        _ = PrepareUpcomingAsync(next, queue[next], requestVersion, cancellation);
    }

    private async Task PrepareUpcomingAsync(int next, MusicTrack original, long version, CancellationTokenSource cancellation)
    {
        var token = cancellation.Token;
        var attemptedDownload = false;
        var opened = false;
        string? warmupAction = null;
        var attempted = false;
        void StartWarmup()
        {
            if (attempted) return;
            attempted = true;
            if (deck is { } owner && playActions.TryGetValue(owner, out var action))
            {
                warmupAction = action.Id;
                session.RecordPlaybackObservation(action.Id, "next_warmup_start", Position, null);
            }
        }
        session.PinPreparingNextPlayback(original.Id);
        try
        {
            var track = session.CurrentRecording(original);
            var early = !ReferenceEquals(attemptedCacheNext, original) && CanDownloadUpcoming(track);
            if (early)
            {
                attemptedCacheNext = original;
                StartWarmup();
            }
            var path = await session.GetKeptPlaybackPathAsync(track, token, background: true)
                ?? await session.GetCachedPlaybackPathAsync(track, token, background: true);
            token.ThrowIfCancellationRequested();
            if (path is null && early && CanDownloadUpcoming(track))
            {
                downloadingUpcoming = attemptedDownload = true;
                if (!track.Saved)
                    track = await session.EnsureServerRecordingAsync(track, token, background: true, prefetch: true);
                path = await session.CachePlaybackAsync(track, token, lead: Math.Max(0, Duration - Position),
                    background: true, upcoming: true);
            }
            if (path is null)
            {
                // On other connections only open an existing stream near the transition.
                if (!session.CanWarmPlayback || !session.CanStream || !track.Saved || !session.Connected)
                    return;
                if (warmupFailures == 0 && Duration - Position > FadeDuration + 8)
                {
                    attemptedNext = null; retryUpcomingAt = Environment.TickCount64 + 2000;
                    return;
                }
                StartWarmup();
                path = await session.StreamPlaybackAsync(track, 0, token, background: true);
            }
            token.ThrowIfCancellationRequested();
            if (version != requestVersion || next >= queue.Count || !ReferenceEquals(queue[next], original) || standby is null) return;
            track = session.PlaybackRecording(session.CurrentRecording(track), path);
            if (manualQueue.Remove(original)) { track = track with { }; manualQueue.Add(track); }
            queue[next] = track;
            incomingFailed = false;
            standby.Stop(); playActions.Remove(standby); standby.TransportEnabled = false; standby.Volume = 0;
            MarkStream(standby, path);
            StartWarmup();
            standbyWarmupAction = warmupAction;
            preparedTrack = track;
            standby.PlayFile(path, track.Title, track.Channel, false, background: true);
            if (!incomingFailed) session.PinUpcomingPlayback(track.Id);
            if (MusicSession.IsStream(path)) _ = WatchUpcomingOpenAsync(standby, track, token);
            cancellation.CancelAfter(Timeout.InfiniteTimeSpan);
            opened = !incomingFailed;
        }
        catch (Exception error)
        {
            // Every failure is recorded with its cause (Android exceptions included), so the server log explains it.
            if (ReferenceEquals(upcomingPreparation, cancellation) && version == requestVersion)
            {
                if (next < queue.Count)
                {
                    StartWarmup();
                    RecordWarmupFailure(queue[next], warmupAction,
                        FailureReason(error, cancelled: token.IsCancellationRequested));
                }
                preparedTrack = null;
                if (standby is { } owner) { streamedDecks.Remove(owner); owner.Stop(); }
            }
        }
        finally
        {
            if (ReferenceEquals(upcomingPreparation, cancellation))
            {
                warming = false; downloadingUpcoming = false; session.PinPreparingNextPlayback(null);
                if (attemptedDownload && !Playing && !opened) Changed?.Invoke();
            }
        }
        if (opened)
        {
            if (standby?.Opening == false) FinishWarmup();
            Changed?.Invoke(); TryBlend();
        }
    }

    // A short cause for a failed playback step: categories and exception type names only, never messages or URLs.
    private static string FailureReason(Exception error, bool cancelled = false) => error switch
    {
        OperationCanceledException or TimeoutException => cancelled ? "cancelled" : "timeout",
        PlaybackOfflineException => "offline",
        FamilyHubApiException { StatusCode: 503 } => "server_busy",
        FamilyHubApiException { StatusCode: 404 or 410 } => "not_found",
        FamilyHubApiException { StatusCode: 401 or 403 } => "unauthorized",
        FamilyHubApiException { StatusCode: 409 } => "changed",
        FamilyHubApiException => "server_error",
        HttpRequestException => "network",
        UnauthorizedAccessException => "storage_denied",
        InvalidDataException => "invalid_data",
        IOException => "io",
        _ => "exception:" + error.GetType().Name,
    };

    private void FinishWarmup()
    {
        if (standbyWarmupAction is not { } action) return;
        standbyWarmupAction = null;
        failedNext = null;
        session.RecordPlaybackObservation(action, "next_warmup_finish", Position, null);
    }

    private void RecordWarmupFailure(MusicTrack track, string? action = null, string? reason = null)
    {
        action ??= standbyWarmupAction;
        if (action is null && deck is { } owner) action = playActions.GetValueOrDefault(owner)?.Id;
        if (action is not null) session.RecordPlaybackObservation(action, "next_warmup_failed", Position, reason ?? "player");
        standbyWarmupAction = null;
        failedNext = track;
        warmupFailures++;
        warmupRetryPosition = Position + 5;
        attemptedNext = null;
        retryUpcomingAt = 0;
        if (!track.Saved || !session.CanWarmPlayback) attemptedCacheNext = null;
    }

    private async Task WatchUpcomingOpenAsync(IAudioDeck owner, MusicTrack track, CancellationToken token)
    {
        try { await Task.Delay(TimeSpan.FromSeconds(8), token); }
        catch (OperationCanceledException) { return; }
        if (ReferenceEquals(preparedTrack, track) && ReferenceEquals(standby, owner) && owner.Opening)
            HandleDeckFailure(owner);
    }

    private bool IncomingReady => !warming && standby is not null && preparedTrack is not null
        && !standby.Opening && !incomingFailed && PreparedIndex > index;

    private void TryBlend()
    {
        if (Current?.PlaybackVersion is "preview-hls" or "preview-source" || preparedTrack?.PlaybackVersion is "preview-hls" or "preview-source") return;
        if (!Autoplay || RepeatMode == "one" || !AutoDj || FollowingHost || blending || preparing || !sourceReady || !Playing || !PlaybackRequested || !IncomingReady || Duration <= 0) return;
        if (Position < Duration - FadeDuration || Duration - Position <= .15) return;
        _ = BlendAsync(completed: true);
    }

    private async Task BlendAsync(double elapsed = 0, double? duration = null, bool completed = false)
    {
        if (!IncomingReady || deck is null || standby is null || blending) return;
        var next = PreparedIndex;
        // A queued recording still downloading can follow the already prepared next song.
        if (next != index + 1) queueSnapshot = null;
        var incomingTrack = queue[next]; queue.RemoveAt(next); queue.Insert(index + 1, incomingTrack);
        upcomingPreparation?.Cancel(); upcomingPreparation?.Dispose();
        using var cancellation = new CancellationTokenSource();
        upcomingPreparation = cancellation; warming = false;
        blending = true; blendTarget = index + 1;
        ApplyVolumes();
        incomingStarted = null; incomingOwner = session.HistoryOwner;
        var version = requestVersion; var outgoing = deck; var incoming = standby;
        var action = BeginPlayback();
        RememberPlaybackAttempt(action, incomingTrack);
        playActions[incoming] = action;
        ObservePlayback(incoming, audible: false);
        try
        {
            if (next != blendTarget) Changed?.Invoke();
            await DeckCrossfade.RunAsync(outgoing, incoming, duration ?? FadeDuration,
                () => PlaybackRequested, SetBlendGain, cancellation.Token, () => incomingFailed, elapsed);
            if (version != requestVersion || !blending) return;
            FinishListening(completed ? "completed" : "skipped");
            eventSource = manualQueue.Contains(incomingTrack) ? "queue" : queueSource == "search" ? "auto_dj" : queueSource;
            eventFinalized = false;
            eventStarted = incomingOwner == session.HistoryOwner && !session.PlaybackPreferences.ListeningHistoryPaused ? incomingStarted : null;
            eventOwner = incomingOwner; incomingStarted = null;
            deck = incoming; standby = outgoing;
            index = blendTarget; Current = incomingTrack; manualQueue.Remove(incomingTrack);
            preparedTrack = null; attemptedNext = null; upcomingPreparation = null;
            // The choice belonged to the song that just faded in; with it left set, shuffle never picked again after a
            // crossfade and a playlist played on in its own order (owner, 18 Dec 2026).
            nextChosen = false; retryUpcomingAt = 0; failedNext = null;
            warmupFailures = 0; warmupRetryPosition = 0;
            blending = false; blendTarget = -1; blendGain = 0;
            listenRecorded = false; listenedSeconds = eventStarted is not null ? incoming.Position : 0; lastListeningPosition = incoming.Position;
            deck.TransportEnabled = !FollowingHost; standby.TransportEnabled = false; standby.Stop(); ApplyVolumes();
            session.PinPlayback(incomingTrack.Id); session.PinUpcomingPlayback(null); session.PinPreparingNextPlayback(null);
            Changed?.Invoke(); WarmNext();
        }
        catch (OperationCanceledException) { }
        catch (Exception)
        {
            if (version == requestVersion && ReferenceEquals(deck, outgoing))
            {
                Report(action, "failed");
                blending = false; blendTarget = -1; preparedTrack = null; incoming.Stop(); blendGain = 0; ApplyVolumes();
                Changed?.Invoke();
                // The outgoing song already ended: start the next song plainly instead of leaving the queue stopped.
                if (outgoing.Duration > 0 && TracePosition(outgoing) >= outgoing.Duration - .1)
                    try { await NextSkippingUnavailableAsync(() => NextCoreAsync(background: true)); }
                    catch (Exception) { session.SetMessage("The next song could not start. Choose a song from the queue.", "error"); }
                else session.SetMessage("The transition could not finish. Choose a song from the queue.", "error");
            }
        }
        finally { if (ReferenceEquals(upcomingPreparation, cancellation)) upcomingPreparation = null; }
    }

    private void CancelUpcoming(bool keepReady = false, bool preserveChoice = false)
    {
        var cancellation = upcomingPreparation;
        upcomingPreparation = null;
        cancellation?.Cancel(); cancellation?.Dispose();
        warming = false; downloadingUpcoming = false; attemptedNext = null; attemptedCacheNext = null;
        standbyWarmupAction = null;
        if (!preserveChoice)
        {
            nextChosen = false; retryUpcomingAt = 0;
            failedNext = null;
            warmupFailures = 0; warmupRetryPosition = 0;
        }
        if (!keepReady)
        {
            FinishIncomingListening("skipped");
            blending = false; blendTarget = -1; preparedTrack = null; blendGain = 0;
            if (standby is { } owner)
            {
                streamedDecks.Remove(owner);
                playActions.Remove(owner);
                owner.Stop();
            }
            session.PinUpcomingPlayback(null);
        }
        session.PinPreparingNextPlayback(null); ApplyVolumes();
    }

    private void ApplyFadeVolumes()
    {
        if (deck is not null) deck.Volume = outgoingVolume * (blending ? 1 - blendGain : 1);
        if (standby is not null) standby.Volume = incomingVolume * blendGain;
    }

    private void SetBlendGain(double gain)
    {
        var previous = ShowingIncoming;
        blendGain = gain;
        ApplyFadeVolumes();
        if (previous != ShowingIncoming) Changed?.Invoke();
    }
}
