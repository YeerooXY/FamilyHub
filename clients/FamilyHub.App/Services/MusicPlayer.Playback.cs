using CommunityToolkit.Maui.Views;
using FamilyHub.Client.Core;
using System.Diagnostics;

namespace FamilyHub.App.Services;

public sealed partial class MusicPlayer
{
    private sealed class PlaybackOfflineException() : InvalidOperationException(
        "This song is not downloaded on this device. Connect to play it.") { }

    private async Task ApplyResumePositionAsync()
    {
        if (resumePosition is not { } position || !sourceReady || preparing || Seeking || deck is not { } owner) return;
        if (owner.Opening)
        {
            // Once per attempt: the server log then shows why a reopened stream has not resumed yet (8 Dec 2026, a stall at 3:11).
            if (resumeStartPending && resumeWaitTraced != requestVersion) { resumeWaitTraced = requestVersion; TracePlayback(owner, "resume_waiting", position, "opening"); }
            return;
        }
        // A reopened stream can report no length for a while; the library's length bounds the seek until it does.
        var length = owner.Duration > 0 ? owner.Duration : Current?.Duration ?? 0;
        var version = requestVersion;
        TracePlayback(owner, "resume_seek", position, owner.Duration > 0 ? null : "length_unknown");
        try
        {
            if (length > 0 && position > length + .5) throw new InvalidOperationException("The saved position is outside this audio source.");
            await SeekDeckAsync(length > 0 ? Math.Clamp(position, 0, Math.Max(0, length - .25)) : Math.Max(0, position), confirm: true);
            if (version != requestVersion || !ReferenceEquals(deck, owner) || !sourceReady) return;
            TracePlayback(owner, "resume_applied", owner.SeekPosition);
        }
        catch (Exception error) when (error is IOException or InvalidOperationException or OperationCanceledException or TimeoutException)
        {
            if (version != requestVersion || !ReferenceEquals(deck, owner) || !sourceReady) return;
            lastListeningPosition = 0;
            lastListeningPosition = TracePosition(owner);
            TracePlayback(owner, "resume_failed", position);
        }
        resumePosition = null;
        if (resumeStartPending)
        {
            resumeStartPending = false;
            owner.SetPlaying(PlaybackRequested);
        }
    }

    public Task PlayAsync(MusicTrack track, IEnumerable<MusicTrack>? sequence = null, int? sequenceStartIndex = null,
        string source = "library", long? requestedAt = null, PlayingList? list = null)
    {
        var started = requestedAt ?? PlaybackTimestamp();
        RequirePlaybackControl();
        return MainThread.InvokeOnMainThreadAsync(() =>
        {
            UserPlaybackRevision++;
            session.MarkLocalPlayback();
            LeaveRemote();
            Autoplay = true;
            FinishListening("skipped"); queueSource = source;
            return PlayCoreAsync(track, sequence, sequenceStartIndex, true, requestedAt: started,
                keepQueueOnFailure: source == "quick_play", newShufflePass: Shuffle && !FollowingHost, list: list);
        });
    }

    private async Task PlayCoreAsync(MusicTrack track, IEnumerable<MusicTrack>? sequence, int? sequenceStartIndex, bool play,
        bool advance = false, bool retry = false, bool background = false, PlayAction? action = null,
        long? requestedAt = null, string? retrySource = null, bool directStream = false, bool keepQueueOnFailure = false,
        bool newShufflePass = false, PlayingList? list = null)
    {
        var started = requestedAt ?? PlaybackTimestamp();
        if (deck is null) throw new InvalidOperationException("Player is starting. Try again.");
        var selected = sequence?.ToList() ?? [track];
        var selectedIndex = sequenceStartIndex ?? selected.FindIndex(t => t.Id == track.Id);
        if (selectedIndex < 0 || selectedIndex >= selected.Count || selected[selectedIndex].Id != track.Id)
            throw new ArgumentException("Choose a recording in this queue.");
        action ??= play ? BeginPlayback(started) : null;
        RememberPlaybackAttempt(action, track);
        var useFallback = retry || advance && ReferenceEquals(track, failedNext) && !directStream;
        var openedNext = !useFallback && !blending && IncomingReady && ReferenceEquals(preparedTrack, track) ? standby : null;
        failedNext = null;
        if (useFallback && action is not null)
        {
            action.Fallback = true; action.Position = null; action.Progressed = false;
            Report(action, "fallback");
        }
        if (!retry)
        {
            FinishListening("skipped");
            eventSource = advance ? SourceOf(track) : manualQueue.Contains(track) ? "queue" : queueSource;
            eventFinalized = false; eventStarted = null;
        }
        if (Current?.Id != track.Id) resumePosition = null;
        var previousQueue = queue.ToList(); var previousIndex = index; var previousTrack = Current; var previousOrder = order;
        var previousManual = manualQueue.ToArray(); var previousIdentity = QueueIdentity;
        var replacementRevision = upcomingReplacementRevision;
        var version = ++requestVersion;
        ControlRevision++; lastHostControl = -1; filteredDrift = 0; largeDriftSamples = 0;
        CancelUpcoming(keepReady: openedNext is not null); preparation?.Cancel();
        using var cancellation = new CancellationTokenSource(retrySource is null ? TimeSpan.FromMinutes(10) : TimeSpan.FromSeconds(12));
        preparation = cancellation;
        preparing = true; waitingForNext = false; nextWanted = null; PlaybackRequested = play; sourceReady = false; resumeStartPending = false;
        if (!ReferenceEquals(sequence, queue)) queueSnapshot = null;
        partialRestore = null;
        queue.Clear(); queue.AddRange(selected); index = selectedIndex;
        if (!advance && (list is not null || !previousQueue.Select(t => t.Id).SequenceEqual(selected.Select(t => t.Id)))) QueueIdentity = list ?? new();
        if (!advance) order = selected.Where(entry => !IsSimilar(entry)).ToList();
        if (!advance) manualQueue.Clear(); else manualQueue.Remove(selected[selectedIndex]);
        if (newShufflePass)
        {
            selected = QueueSongs.ShuffledPass(selected, selectedIndex, manualQueue, Random.Shared);
            if (QueueIdentity.Extended) selected = [selected[0], .. selected.Skip(1).OrderBy(IsSimilar)];
            selectedIndex = index = 0;
            queueSnapshot = null; queue.Clear(); queue.AddRange(selected);
        }
        track = session.CurrentRecording(track);
        Current = track;
        if (!retry) { listenRecorded = false; listenedSeconds = 0; }
        lastListeningPosition = 0;
        streamedDecks.Remove(deck);
        if (playActions.Remove(deck, out var replaced) && replaced != action
            && !replaced.Stages.Contains("playing") && !replaced.Stages.Contains("fallback_playing") && !replaced.Stages.Contains("failed"))
            Report(replaced, "cancelled");
        // The song that is playing stays audible while a new one is prepared, so starting a song never leaves
        // seconds of silence (owner, 10 Dec 2026). The new file replaces it; a failure stops it.
        var holding = play && !retry && !useFallback && openedNext is null && previousTrack is not null
            && previousTrack.Id != track.Id && deck.Playing && !FollowingHost && !RemoteActive;
        if (!holding) deck.Stop();
        session.PinPlayback(null); session.PinPreparingPlayback(track.Id);
#if ANDROID
        openingAttempt = (version, action);
#endif
        Changed?.Invoke();
        void Restore()
        {
            if (!keepQueueOnFailure)
            {
                var replacedUpcoming = replacementRevision != upcomingReplacementRevision;
                var additions = queue.Skip(replacedUpcoming ? index + 1 : selected.Count).ToList();
                queueSnapshot = null; queue.Clear();
                queue.AddRange(replacedUpcoming ? previousQueue.Take(previousIndex + 1) : previousQueue);
                queue.AddRange(additions);
                manualQueue.Clear();
                if (!replacedUpcoming) { QueueIdentity = previousIdentity; foreach (var entry in previousManual) manualQueue.Add(entry); }
                index = previousIndex; Current = previousTrack;
                order = replacedUpcoming ? queue.ToList() : previousOrder;
            }
            if (retrySource is null) PlaybackRequested = false;
            session.PinPlayback(null);
        }
        try
        {
            if (openedNext is not null)
            {
                deck.TransportEnabled = false;
                standby = deck; deck = openedNext;
                preparedTrack = null; session.PinUpcomingPlayback(null);
                Current = queue[index] = selected[selectedIndex];
                session.PinPlayback(Current.Id);
                if (action is not null) playActions[deck] = action;
                sourceReady = true; deck.TransportEnabled = !FollowingHost; ApplyVolumes();
                deck.SetPlaying(PlaybackRequested);
                if (PlaybackRequested && action is not null) _ = WatchPlaybackStartAsync(deck, action, version);
                return;
            }
            var path = await PrepareFile(track, cancellation.Token, background: background, action: action,
                fallback: useFallback, retrySource: retrySource, directStream: directStream);
            cancellation.Token.ThrowIfCancellationRequested();
            if (version != requestVersion) return;
            track = path == retrySource && previousTrack is not null
                ? previousTrack : session.PlaybackRecording(session.CurrentRecording(track), path);
            if (selected[selectedIndex].IsDeezerSuggestion && !track.IsDeezerSuggestion)
            {
                var original = order.FindIndex(entry => entry.Id == selected[selectedIndex].Id);
                if (original >= 0) order[original] = track;
            }
            Current = queue[index] = track = TakePlace(queue[index], track); session.PinPlayback(track.Id);
            // Before the new song counts as ready, or the old one's last position is taken for it.
            if (holding) deck.Stop();
            sourceReady = true; deck.TransportEnabled = !FollowingHost; ApplyVolumes();
            MarkStream(deck, path);
            if (action is not null) playActions[deck] = action;
            resumeStartPending = PlaybackRequested && resumePosition is > 0;
            deck.PlayFile(path, track.Title, track.Channel, PlaybackRequested && !resumeStartPending, background);
            if (PlaybackRequested && action is not null) _ = WatchPlaybackStartAsync(deck, action, version);
        }
        catch (OperationCanceledException error)
        {
            if (version != requestVersion) { Report(action, "cancelled"); return; }
            if (retrySource is null) Report(action, "failed", "timeout");
            if (holding) deck.Stop();
            sourceReady = false; Restore();
            throw new InvalidOperationException("The server took too long to prepare this song. Try playing it again.", error);
        }
        catch (Exception error)
        {
            if (version != requestVersion) return;
            if (retrySource is null) Report(action, "failed", FailureReason(error));
            if (holding) deck.Stop();
            unavailableNext = advance && error is FamilyHubApiException { StatusCode: 404 or 410 } ? selected[selectedIndex] : null;
            unavailableWanted = PlaybackRequested;
            sourceReady = false; Restore(); throw;
        }
        finally
        {
            if (version == requestVersion)
            {
#if ANDROID
                openingAttempt = default;
#endif
                preparation = null; preparing = false; session.PinPreparingPlayback(null); Changed?.Invoke();
                await ApplyResumePositionAsync();
                if (Playing) WarmNext();
            }
        }
    }

    private async Task<string> PrepareFile(MusicTrack track, CancellationToken token, bool background = false,
        PlayAction? action = null, bool fallback = false, string? retrySource = null, bool directStream = false)
    {
        var path = await session.GetKeptPlaybackPathAsync(track, token, background);
        if (path is not null) { Report(action, "kept_download"); return path; }
        if (retrySource is not null)
        {
            // A whole copy of this song kept while it streamed survives a lost connection; otherwise reopen the same stream
            // edition so the native seek still uses the same timeline.
            path = await session.GetCachedPlaybackPathAsync(track, token, background);
            if (path is not null) { Report(action, "cache_hit"); return path; }
            return retrySource;
        }
        if (!directStream || !session.Connected || !session.CanStream)
        {
            if (!fallback || !session.Connected)
            {
                path = await session.GetCachedPlaybackPathAsync(track, token, background);
                if (path is not null) { Report(action, "cache_hit"); return path; }
                Report(action, "cache_miss");
            }
        }
        if (!session.Connected) throw new PlaybackOfflineException();
        async Task<T> OpenWithRetry<T>(Func<Task<T>> open, Func<Task<MusicTrack>>? refreshRecording = null)
        {
            var refresh = false;
            for (var attempt = 0; ; attempt++)
            {
                token.ThrowIfCancellationRequested();
                try
                {
                    if (refresh)
                    {
                        await refreshRecording!();
                        refresh = false;
                    }
                    return await open();
                }
                catch (FamilyHubApiException error) when (attempt < playbackOpenRetryDelays.Length
                    && (error.StatusCode == 503 || error.StatusCode == 409 && refreshRecording is not null))
                {
                    refresh |= error.StatusCode == 409;
                    var delay = Math.Max(playbackOpenRetryDelays[attempt], error.RetryAfter?.TotalMilliseconds ?? 0);
                    await Task.Delay(TimeSpan.FromMilliseconds(Math.Min(delay, TimeSpan.FromDays(1).TotalMilliseconds)), token);
                }
            }
        }
        var saved = await OpenWithRetry(() => session.EnsureServerRecordingAsync(track, token, session.CanStream,
            background, action: action?.Id, fallback: fallback));
        async Task<MusicTrack> RefreshRecording() => saved = await session.EnsureServerRecordingAsync(saved, token, session.CanStream,
            background, action: action?.Id, fallback: true);
        Task<string> OpenStream() => session.StreamPlaybackAsync(saved, 0, token, background, action?.Id);
        if (session.CanStream && (!fallback || !ReferenceEquals(saved, track)))
        {
            try { return await OpenWithRetry(OpenStream, RefreshRecording); }
            catch (Exception error) when (!fallback && !directStream && error is (InvalidDataException or HttpRequestException
                or FamilyHubApiException { StatusCode: not (503 or 409) }))
            {
                Report(action, "stream_failed", FailureReason(error));
                if (action is not null) action.Fallback = true;
                Report(action, "fallback");
                await OpenWithRetry(RefreshRecording);
                return await OpenWithRetry(OpenStream, RefreshRecording);
            }
        }
        return await OpenWithRetry(() => session.CachePlaybackAsync(saved, token, background: background), RefreshRecording);
    }

    public Task ToggleAsync() => RemoteActive ? RemoteToggleAsync() : ToggleCoreAsync(true);

    internal Task SetTransportPlayingAsync(bool play) => ToggleCoreAsync(true, play);

    private Task ToggleCoreAsync(bool localUserAction, bool? play = null)
    {
        var started = PlaybackTimestamp();
        return MainThread.InvokeOnMainThreadAsync(async () =>
        {
            RequirePlaybackControl();
            if (deck is null || Current is null || RemoteActive) return;
            var interrupted = PlaybackInterrupted;
            var start = play ?? (interrupted || !PlaybackRequested);
            // Play and pause after the end of a list are about its last song: the next one no longer cuts in.
            waitingForNext = false;
            if (play.HasValue && start == PlaybackRequested && !interrupted) return;
            if (localUserAction) UserPlaybackRevision++;
            if (localUserAction && start) session.MarkLocalPlayback();
            if (interrupted) SaveInterruptedPosition();
            if (start && (interrupted || !preparing && !sourceReady))
            {
                await PlayCoreAsync(Current, queue, index, true, advance: true, retry: interrupted,
                    background: !localUserAction, requestedAt: started);
                return;
            }
            PlaybackRequested = start;
            ControlRevision++;
            if (PlaybackRequested && !preparing && !blending)
            {
                var action = BeginPlayback(started);
                RememberPlaybackAttempt(action, Current);
                playActions[deck] = action;
                _ = WatchPlaybackStartAsync(deck, action, requestVersion);
            }
            if (!PlaybackRequested && !blending) CancelUpcoming(preserveChoice: true);
            if (interrupted)
            {
                sourceReady = false;
                deck.Stop(); session.PinPlayback(null);
            }
            else if (!preparing && !resumeStartPending) { deck.SetPlaying(PlaybackRequested); if (blending) standby?.SetPlaying(PlaybackRequested); }
            // The song before this one sounds on while it loads: a pause silences it, and Play then waits for the new one.
            else if (preparing && !PlaybackRequested) deck.SetPlaying(false);
            if (PlaybackRequested && !blending) WarmNext();
            Changed?.Invoke();
        });
    }

    private async Task SeekDeckAsync(double seconds, bool confirm = false)
    {
        if (deck is not { } owner || Seeking) return;
        var version = requestVersion;
        seekingVersion = version; lastListeningPosition = seconds; session.InvalidateListeningBaseline();
        if (playActions.TryGetValue(owner, out var action)) action.Position = null;
        try
        {
            var seek = owner.SeekAsync(seconds);
            if (confirm) await seek.WaitAsync(TimeSpan.FromSeconds(8));
            else await seek;
            if (confirm)
            {
                owner.RefreshPosition();
                var actual = owner.SeekPosition;
                if (!double.IsFinite(actual) || Math.Abs(actual - seconds) > .5)
                    throw new InvalidOperationException("The player could not restore the saved position.");
            }
        }
        finally
        {
            if (seekingVersion == version) seekingVersion = null;
            if (requestVersion == version) { SeekRevision++; session.InvalidateListeningBaseline(); Changed?.Invoke(); }
        }
    }

    public Task SeekAsync(double seconds) => SeekAsync(seconds, background: false);

    private Task SeekAsync(double seconds, bool background) => RemoteActive ? RemoteSeekAsync(seconds) : MainThread.InvokeOnMainThreadAsync(async () =>
    {
        RequirePlaybackControl();
        if (!CanSeek || deck is null || !double.IsFinite(seconds)) return;
        if (!background) { UserPlaybackRevision++; waitingForNext = false; }
        ControlRevision++;
        if (!sourceReady && resumePosition is not null)
        {
            resumePosition = Math.Clamp(seconds, 0, Duration);
            Changed?.Invoke();
            return;
        }
        if (blending || downloadingUpcoming) CancelUpcoming(preserveChoice: true);
        lastListeningPosition = Math.Clamp(seconds, 0, Duration);
        var version = requestVersion;
        try { await SeekDeckAsync(lastListeningPosition); }
        catch (Exception error) when (error is TimeoutException or OperationCanceledException or InvalidOperationException)
        {
            if (version == requestVersion)
                session.SetMessage("The player could not seek to that position. Try again.", "error", playback: true);
            return;
        }
        if (version == requestVersion && Playing) WarmNext();
    });
}
