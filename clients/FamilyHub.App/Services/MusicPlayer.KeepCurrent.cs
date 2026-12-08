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
        _ = KeepCurrentAsync(track, cancel.Token);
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
