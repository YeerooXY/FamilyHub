using CommunityToolkit.Maui.Views;
using FamilyHub.Client.Core;
using System.Diagnostics;

namespace FamilyHub.App.Services;

public sealed partial class MusicPlayer
{
    public PlaybackResume? CaptureResume() => Current is { IsDeezerSuggestion: false } && !RemoteActive && !FollowingHost && !Preparing && index >= 0
        ? CaptureQueue() : null;

    private PlaybackResume CaptureQueue()
    {
        var songs = queue.Where(t => !t.IsDeezerSuggestion).ToList();
        var at = queue.Take(index).Count(t => !t.IsDeezerSuggestion);
        // A saved queue holds 1000 songs; a radio that ran for days keeps the part it is in.
        var start = Math.Min(at, Math.Max(0, songs.Count - 1000));
        var window = songs.Skip(start).Take(1000).ToList();
        return new() { TrackIds = window.Select(t => t.Id).ToList(), Queued = QueueSongs.Positions(window, manualQueue, at - start),
            Songs = QueueSongs.Names(window.Skip(at - start).Concat(window.Take(at - start))), Index = at - start, Position = Math.Max(0, Position),
            Shuffle = Shuffle, RepeatMode = RepeatMode, Autoplay = Autoplay, Radio = QueueIdentity.Radio };
    }

    // Set while the restored queue is missing songs the phone could not find yet (no connection, library still loading).
    // The saved queue must not be overwritten by this shorter one; the full queue is restored when the songs are known.
    private PlaybackResume? partialRestore;
    public bool PartialRestore => partialRestore is not null;

    public void RestoreResume(PlaybackResume state, IEnumerable<MusicTrack> available)
    {
        var live = Current is not null && (sourceReady || preparing || PlaybackRequested);
        // A partly restored queue that is already playing the saved song is completed in place, without touching playback.
        var completing = live && partialRestore is { } partial && Current is { } playing && partial.Index < partial.TrackIds.Count
            && state.TrackIds.Count > queue.Count && state.TrackIds[state.Index] == playing.Id;
        if (live && !completing || FollowingHost || !state.IsValid) return;
        var recordings = available.DistinctBy(t => t.Id).ToDictionary(t => t.Id);
        var restored = state.TrackIds.Select((id, at) => (id, at)).Where(row => recordings.ContainsKey(row.id)).ToList();
        if (restored.Count == 0) return;
        // The saved song may be one the phone cannot find in the library or downloads (a streamed search result that failed to
        // play). The queue is still restored, starting at the next saved song that exists, or the last one before it.
        var exact = restored.FindIndex(row => row.at == state.Index);
        var start = exact >= 0 ? exact : restored.FindIndex(row => row.at > state.Index) is var later and >= 0 ? later : restored.Count - 1;
        partialRestore = restored.Count < state.TrackIds.Count ? state : null;
        queueSnapshot = null; queue.Clear(); queue.AddRange(restored.Select(row => recordings[row.id]));
        manualQueue.Clear();
        for (var i = start + 1; i < restored.Count; i++)
            if (state.Queued?.Contains(restored[i].at) == true)
            {
                queue[i] = queue[i] with { };
                manualQueue.Add(queue[i]);
            }
        order = queue.Where(t => !manualQueue.Contains(t)).ToList();
        index = start;
        if (completing) { Changed?.Invoke(); return; }
        Shuffle = state.Shuffle ?? Shuffle;
        QueueIdentity = new() { Radio = state.Radio };
        Current = queue[index];
        resumePosition = exact < 0 ? null : Current.Duration > 0 ? Math.Min(state.Position, Current.Duration) : state.Position;
        queueSource = "other"; sourceReady = false; PlaybackRequested = false; Changed?.Invoke();
    }

    private void HandleDeckFailure(IAudioDeck owner)
    {
        var streamed = streamedDecks.Remove(owner, out var streamSource);
        var action = playActions.GetValueOrDefault(owner);
        if (ReferenceEquals(deck, owner))
        {
            if (!sourceReady || RemoteActive) return;
            TracePlayback(owner, "interrupted", TracePosition(owner));
            if (streamed) Report(action, "stream_failed");
            SaveInterruptedPosition();
            if (PlaybackRequested && !FollowingHost && Current is { } interrupted &&
                streamed && streamSource is not null && (resumePosition is > 0 || action is { StreamRetries: > 0 }))
            {
                action ??= BeginPlayback();
                RememberPlaybackAttempt(action, interrupted);
                sourceReady = false; resumeStartPending = false;
                _ = RecoverStreamAsync(owner, interrupted, action, streamSource);
                return;
            }
            if (PlaybackRequested && Current is { } current && action?.Fallback != true
                && (streamed || current.Saved && session.Connected))
            {
                sourceReady = false;
                _ = RecoverPlaybackAsync(current, action);
                return;
            }
            StopAfterFailure(owner, action);
        }
        else if (ReferenceEquals(standby, owner))
        {
            if (!receivingHandoff && preparedTrack is { } next)
            {
                RecordWarmupFailure(next);
                if (streamed && deck is not null) Report(playActions.GetValueOrDefault(deck), "next_stream_failed");
            }
            Report(action, "failed");
            FinishIncomingListening("stopped"); incomingFailed = true; preparedTrack = null;
            session.PinUpcomingPlayback(null);
            if (!blending && !receivingHandoff) owner.Stop();
        }
    }

    private void SaveInterruptedPosition()
    {
        var position = sourceReady && deck is { } owner ? TracePosition(owner) : Position;
        var checkpoint = Math.Max(position, resumePosition ?? 0);
        resumePosition = checkpoint > 0 ? checkpoint : null;
    }

    private void StopAfterFailure(IAudioDeck owner, PlayAction? action)
    {
        Report(action, "failed");
        FinishListening("stopped"); sourceReady = false; resumeStartPending = false; PlaybackRequested = false;
        if (downloadingUpcoming) CancelUpcoming();
        owner.Stop(); session.PinPlayback(null);
        session.SetMessage("Playback stopped. Retry the song or play a downloaded copy.", "error", playback: true);
        Changed?.Invoke();
    }

    private async Task RecoverStreamAsync(IAudioDeck owner, MusicTrack track, PlayAction action, string source)
    {
        var version = requestVersion;
        streamRecoveryVersion = version;
        if (blending) CancelUpcoming();
        owner.Stop();
        session.PinPlayback(null);
        Changed?.Invoke();
        try
        {
            while (action.StreamRetries < streamRetryDelays.Length)
            {
                await Task.Delay(streamRetryDelays[action.StreamRetries]);
                if (version != requestVersion || !ReferenceEquals(deck, owner) || !PlaybackRequested || FollowingHost) return;
                action.StreamRetries++;
                session.RecordPlaybackObservation(action.Id, "stream_retry", resumePosition ?? 0, null);
                streamRecoveryVersion = null;
                var attemptVersion = version + 1;
                try
                {
                    await PlayCoreAsync(track, queue, index, true, advance: true, retry: true, background: true,
                        action: action, retrySource: source);
                    return;
                }
                catch (Exception error) when (IsPlaybackOpenFailure(error))
                {
                    if (requestVersion != attemptVersion || !PlaybackRequested || FollowingHost) return;
                    version = attemptVersion;
                    streamRecoveryVersion = version;
                    Changed?.Invoke();
                }
            }
            if (Autoplay && (index + 1 < queue.Count || RepeatMode == "all" && queue.Count > 1))
            {
                FinishListening("stopped");
                Report(action, "failed");
                var checkpoint = resumePosition;
                resumePosition = null;
                try
                {
                    await NextSkippingUnavailableAsync(() => NextCoreAsync(background: true, directStream: true));
                    if (requestVersion == version + 1)
                        session.RecordPlaybackObservation(action.Id, "stream_skipped", checkpoint ?? 0, null);
                }
                catch (Exception error) when (IsPlaybackOpenFailure(error))
                {
                    if (requestVersion == version + 1)
                    {
                        resumePosition = checkpoint;
                        session.SetMessage("The next song could not start. Choose a song from the queue.", "error", playback: true);
                        Changed?.Invoke();
                    }
                }
            }
            else StopAfterFailure(owner, action);
        }
        finally
        {
            if (streamRecoveryVersion == version)
            {
                streamRecoveryVersion = null;
                if (version == requestVersion) Changed?.Invoke();
            }
        }
    }

    private static bool IsPlaybackOpenFailure(Exception error) =>
        error is IOException or InvalidOperationException or HttpRequestException or FamilyHubApiException
            or InvalidDataException or OperationCanceledException or UnauthorizedAccessException or TimeoutException;

    private async Task RecoverPlaybackAsync(MusicTrack track, PlayAction? action)
    {
        var version = requestVersion + 1;
        try { await PlayCoreAsync(track, queue, index, !FollowingHost, true, retry: true, background: true, action: action); }
        catch (Exception error) when (IsPlaybackOpenFailure(error))
        {
            if (requestVersion == version)
                session.SetMessage("Playback stopped. Retry the song or play a downloaded copy.", "error", playback: true);
        }
    }

    private async Task AdvanceAfterEndAsync()
    {
        try
        {
            FinishListening("completed");
            if (Autoplay && RepeatMode == "one" && !FollowingHost && Current is { } repeated)
                await PlayCoreAsync(repeated, queue, index, true, true, background: true);
            else if (Autoplay && (index + 1 < queue.Count || RepeatMode == "all" && !FollowingHost))
                await NextSkippingUnavailableAsync();
            else { waitingForNext = Autoplay && !FollowingHost; waitingSince = DateTime.UtcNow; PlaybackRequested = false; deck?.SetPlaying(false); Changed?.Invoke(); }
        }
        catch (Exception) { session.SetMessage("The next song could not start. Choose a song from the queue.", "error"); }
    }

    // The next song needs the server but the connection dropped (8 Dec 2026: the phone lost its route after the screen locked
    // and the queue stopped between songs). Wait for the server and start the same song, unless the listener chose something else.
    private async Task NextWhenServerAnswersAsync()
    {
        try { await NextCoreAsync(background: true); }
        catch (Exception error) when (IsPlaybackOpenFailure(error) && !session.Connected)
        {
            var version = requestVersion;
            if (!await WaitForServerAsync(version)) throw;
            await NextCoreAsync(background: true);
        }
    }

    // A song the server has no recording for (a suggestion it cannot match, a removed library song) is dropped from the
    // queue and the queue goes on (15 Dec 2026: Auto DJ stopped after "Unholy" twice with "The next song could not start").
    // Every automatic advance goes through here; three missing songs in a row still stop with the message.
    private async Task NextSkippingUnavailableAsync(Func<Task>? advance = null)
    {
        advance ??= NextWhenServerAnswersAsync;
        for (var skipped = 0; ; skipped++)
        {
            unavailableNext = null;
            var version = requestVersion;
            try { await advance(); return; }
            catch (FamilyHubApiException error) when (error.StatusCode is 404 or 410 && skipped < 3 && unavailableNext is { } gone
                && !FollowingHost && version + 1 == requestVersion && queue.IndexOf(gone) > index)
            {
                queue.Remove(gone); order.Remove(gone); manualQueue.Remove(gone); queueSnapshot = null;
                if (ReferenceEquals(preparedTrack, gone) || ReferenceEquals(failedNext, gone)) { failedNext = null; CancelUpcoming(); }
                Changed?.Invoke();
                if (index + 1 >= queue.Count && (RepeatMode != "all" || queue.Count <= 1)) throw;
                // Play, Pause or Stop, pressed while the missing song was looked for, counts for the next one.
                PlaybackRequested = unavailableWanted;
            }
        }
    }

    /// <summary>Tries to reconnect every 5 to 30 seconds for up to five minutes. False when the listener moved on or the server stayed away.</summary>
    private async Task<bool> WaitForServerAsync(long version)
    {
        var until = Environment.TickCount64 + 300_000;
        for (var attempt = 0; Environment.TickCount64 < until; attempt++)
        {
            await Task.Delay(Math.Min(30_000, 5_000 << Math.Min(attempt, 3)));
            if (version != requestVersion || FollowingHost) return false;
            if (!session.Connected) await session.RefreshLibraryAutomaticallyAsync();
            if (session.Connected) return version == requestVersion;
        }
        return false;
    }

    private void MarkStream(IAudioDeck target, string source) { if (MusicSession.IsStream(source)) streamedDecks[target] = source; else streamedDecks.Remove(target); }
}
