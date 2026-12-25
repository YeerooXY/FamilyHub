using Foundation;
using MediaPlayer;
using UIKit;
using FamilyHub.App.Services;
using FamilyHub.Client.Core;

namespace FamilyHub.App;

/// <summary>
/// The iPhone's lock screen, Control Center, headset and car controls: the song that plays, its picture and time, with
/// Previous, Play/Pause, Next and seeking. The counterpart of Android's PlaybackControls.
/// </summary>
internal sealed class NowPlayingControls
{
    // The iPhone counts the time on by itself. It hears the real position again once the two are this far apart, in seconds.
    private const double Drift = 1.5;

    private sealed record Shown(string Account, string Id, string Title, string Artist, string? Album, double Duration,
        bool Playing, bool CanSkip, bool CanSeek, UIImage? Artwork);

    private static NowPlayingControls? current;

    private readonly MusicPlayer player;
    private readonly MusicSession session;
    private Shown? shown;
    private double shownPosition;
    private long shownAt;
    private (string Account, string Id)? artworkFor;
    private CancellationTokenSource? artworkLoad;
    private UIImage? artwork;

    internal static void Start(MusicPlayer player, MusicSession session) => current ??= new NowPlayingControls(player, session);

    /// <summary>Shows the current song again after the toolkit has cleared the lock screen.</summary>
    internal static void Republish() => current?.Publish();

    private NowPlayingControls(MusicPlayer player, MusicSession session)
    {
        this.player = player; this.session = session;
        var commands = MPRemoteCommandCenter.Shared;
        commands.PlayCommand.AddTarget(_ => Run(() => player.SetTransportPlayingAsync(true)));
        commands.PauseCommand.AddTarget(_ => Run(() => player.SetTransportPlayingAsync(false)));
        commands.TogglePlayPauseCommand.AddTarget(_ => Run(player.ToggleAsync));
        commands.NextTrackCommand.AddTarget(_ => Run(player.NextAsync));
        commands.PreviousTrackCommand.AddTarget(_ => Run(player.PreviousAsync));
        commands.ChangePlaybackPositionCommand.AddTarget(args => args is MPChangePlaybackPositionCommandEvent seek
            ? Seek(seek.PositionTime) : MPRemoteCommandHandlerStatus.CommandFailed);
        // On a locked iPhone the player reports only pauses and song changes; its ticks correct the time.
        player.Changed += Update; player.Ticked += Update;
        Update();
    }

    private void Update()
    {
        if (!MainThread.IsMainThread) { MainThread.BeginInvokeOnMainThread(Update); return; }
        var playback = player.NotificationPlayback;
        if (playback.Track is not { } track)
        {
            if (shown is null) return;
            artworkLoad?.Cancel();
            shown = null; artworkFor = null; artwork = null;
            Publish();
            return;
        }
        var identity = (Account: session.ArtworkScope, track.Id);
        // A Listen Together guest follows the host and cannot skip or seek.
        var next = new Shown(identity.Account, track.Id, track.Title, track.Channel, track.LibraryAlbum,
            Math.Round(Math.Max(playback.Duration, track.Duration)), playback.Playing, !player.FollowingHost,
            playback.CanSeek && !player.FollowingHost, artworkFor == identity ? artwork : null);
        var trackChanged = next.Id != shown?.Id || next.Account != shown.Account;
        // During a seek the player still reports the old position.
        if (player.Seeking && !trackChanged) return;
        if (next == shown && Math.Abs(playback.Position - ExpectedPosition) <= Drift) return;
        shown = next; shownPosition = playback.Position; shownAt = Environment.TickCount64;
        Publish();
        if (!trackChanged || artworkFor == identity) return;
        artworkLoad?.Cancel();
        artworkLoad = new CancellationTokenSource();
        _ = LoadArtworkAsync(track, identity, artworkLoad);
    }

    private double ExpectedPosition => shownPosition + (shown is { Playing: true } ? (Environment.TickCount64 - shownAt) / 1000d : 0);

    private void Publish()
    {
        var center = MPNowPlayingInfoCenter.DefaultCenter;
        var commands = MPRemoteCommandCenter.Shared;
        commands.PlayCommand.Enabled = commands.PauseCommand.Enabled = commands.TogglePlayPauseCommand.Enabled = shown is not null;
        commands.NextTrackCommand.Enabled = commands.PreviousTrackCommand.Enabled = shown is { CanSkip: true };
        commands.ChangePlaybackPositionCommand.Enabled = shown is { CanSeek: true };
        // The toolkit switches this one on, and nothing answers it any more.
        commands.SeekBackwardCommand.Enabled = false;
        if (shown is not { } song)
        {
            center.NowPlaying = null!; // Apple's way to clear it.
            return;
        }
        var info = new MPNowPlayingInfo
        {
            Title = song.Title, Artist = song.Artist, AlbumTitle = song.Album ?? "", IsLiveStream = false,
            PlaybackDuration = song.Duration, ElapsedPlaybackTime = ExpectedPosition, PlaybackRate = song.Playing ? 1 : 0
        };
        if (song.Artwork is { } picture) info.Artwork = new MPMediaItemArtwork(picture.Size, _ => picture);
        center.NowPlaying = info;
    }

    private async Task LoadArtworkAsync(MusicTrack track, (string Account, string Id) identity, CancellationTokenSource pending)
    {
        try
        {
            var uri = await session.GetArtworkAsync(track, pending.Token);
            var comma = uri?.IndexOf(',') ?? -1;
            if (comma < 0 || pending.IsCancellationRequested) return;
            var picture = UIImage.LoadFromData(NSData.FromArray(Convert.FromBase64String(uri![(comma + 1)..])));
            if (picture is null) return;
            await MainThread.InvokeOnMainThreadAsync(() =>
            {
                if (pending.IsCancellationRequested) return;
                artwork = picture; artworkFor = identity;
                Update();
            });
        }
        catch (Exception error) when (error is OperationCanceledException or FormatException or IOException or HttpRequestException
            or FamilyHubApiException or UnauthorizedAccessException) { }
        finally
        {
            if (ReferenceEquals(artworkLoad, pending)) artworkLoad = null;
            pending.Dispose();
        }
    }

    private MPRemoteCommandHandlerStatus Seek(double seconds)
    {
        if (shown is null) return MPRemoteCommandHandlerStatus.NoActionableNowPlayingItem;
        // The time stays where the finger left it while the player gets there.
        shownPosition = seconds; shownAt = Environment.TickCount64;
        Publish();
        return Run(() => player.SeekAsync(seconds));
    }

    private MPRemoteCommandHandlerStatus Run(Func<Task> action)
    {
        if (shown is null) return MPRemoteCommandHandlerStatus.NoActionableNowPlayingItem;
        _ = Handle();
        return MPRemoteCommandHandlerStatus.Success;

        async Task Handle()
        {
            try { await action(); }
            catch (Exception) { /* Following a host or nothing queued: the control does nothing. */ }
        }
    }
}
