using FamilyHub.Client.Core;

namespace FamilyHub.App.Services;

/// <summary>
/// Keeps the whole song that is streaming on the device (8 Dec 2026). A locked phone lost its route for a minute or two and
/// recovery reopened the same stream, which failed until the song was skipped. With the full file downloaded in the
/// background, recovery continues from the local copy at the same position. Uses the same rules as the next-song download:
/// Wi-Fi or Ethernet without Data saver, and the playback cache limit.
/// </summary>
public sealed partial class MusicPlayer
{
    private MusicTrack? keptCurrent;
    private CancellationTokenSource? keepCurrentCancel;
    private Task keepCurrentTask = Task.CompletedTask;
    private string? keptAhead;
    private CancellationTokenSource? keepAheadCancel;

    /// <summary>Songs after the next one that are kept on the device as well (the next one has its own warm-up).</summary>
    internal const int KeptAhead = 2;

    private void KeepCurrent()
    {
        if (!ReferenceEquals(keptCurrent, Current))
        {
            keepCurrentCancel?.Cancel();
            keepCurrentCancel = null;
            keptCurrent = null;
        }
        if (keptCurrent is not null || Current is not { } track || deck is not { } owner || !streamedDecks.ContainsKey(owner)
            || !session.CanCacheUpcoming || !session.Connected || !sourceReady || !Playing || FollowingHost
            || track.PlaybackVersion is "preview-hls" or "preview-source") return;
        keptCurrent = track;
        var cancel = keepCurrentCancel = new CancellationTokenSource();
        keepCurrentTask = KeepCurrentAsync(track, cancel.Token);
    }

    /// <summary>
    /// Downloads the two songs after the next one, one at a time, once the playing song is safe on the device and 30 seconds
    /// have played, so a longer gap in the connection does not stop the queue. Skipped with shuffle (the order is picked at
    /// each change) and with repeat one. A queue change cancels the downloads and starts over for the new order.
    /// </summary>
    private void KeepAhead()
    {
        if (Shuffle || RepeatMode == "one" || FollowingHost || !Playing || Position < 30
            || !session.CanCacheUpcoming || !session.Connected || index + 2 >= queue.Count) return;
        var ahead = queue.Skip(index + 2).Take(KeptAhead).ToArray();
        var signature = string.Join('|', ahead.Select(track => track.Id));
        if (signature == keptAhead) return;
        keepAheadCancel?.Cancel();
        keptAhead = signature;
        var cancel = keepAheadCancel = new CancellationTokenSource();
        _ = KeepAheadAsync(ahead, keepCurrentTask, cancel.Token);
    }

    private async Task KeepAheadAsync(MusicTrack[] ahead, Task current, CancellationToken token)
    {
        await current;
        foreach (var original in ahead)
        {
            if (token.IsCancellationRequested || !session.CanCacheUpcoming || !session.Connected) return;
            try
            {
                var track = session.CurrentRecording(original);
                if (await session.GetKeptPlaybackPathAsync(track, token, background: true) is not null
                    || await session.GetCachedPlaybackPathAsync(track, token, background: true) is not null) continue;
                if (!track.Saved) track = await session.EnsureServerRecordingAsync(track, token, background: true, prefetch: true);
                await session.CachePlaybackAsync(track, token, lead: 600, background: true, upcoming: true);
            }
            catch (Exception error) when (error is OperationCanceledException or IOException or HttpRequestException
                or FamilyHubApiException or InvalidDataException or InvalidOperationException or TimeoutException)
            {
                if (token.IsCancellationRequested) return;
            }
        }
    }

    private async Task KeepCurrentAsync(MusicTrack track, CancellationToken token)
    {
        try { await session.CachePlaybackAsync(track, token, background: true, upcoming: true); }
        catch (Exception error) when (error is OperationCanceledException or IOException or HttpRequestException
            or FamilyHubApiException or InvalidDataException or InvalidOperationException or TimeoutException)
        {
            // The stream keeps playing; a later song tries again.
        }
    }
}
