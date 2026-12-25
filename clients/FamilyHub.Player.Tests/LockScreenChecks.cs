using FamilyHub.App;
using FamilyHub.App.Services;
using FamilyHub.Client.Core;
using MediaPlayer;

// The iPhone's lock screen (owner, 25 Dec 2026: "it always has the last song"). NowPlayingControls runs here with the real player;
// Apple's classes and the toolkit are stand-ins. The toolkit writes the song of whichever deck gets or loses its source.
internal static class LockScreenChecks
{
    private static void Check(bool ok, string message) { if (!ok) throw new Exception(message); }
    private static MPNowPlayingInfo? Shown => MPNowPlayingInfoCenter.DefaultCenter.NowPlaying;
    private static MPRemoteCommandCenter Buttons => MPRemoteCommandCenter.Shared;
    private static string State => Shown is { } info ? $"{info.Title}, {info.ElapsedPlaybackTime:0.0} of {info.PlaybackDuration}, rate {info.PlaybackRate}" : "nothing";

    public static async Task RunAsync()
    {
        var toolkitWrites = new List<string>();
        WindowsAudioPlayer.SourceChanged = title =>
        {
            toolkitWrites.Add(title);
            MPNowPlayingInfoCenter.DefaultCenter.NowPlaying = new() { Title = title, PlaybackDuration = 0, PlaybackRate = 1 };
            NowPlayingControls.Republish();
        };
        try
        {
            var songs = Enumerable.Range(0, 4).Select(i => new MusicTrack("lock" + i, "Song " + i, "Artist " + i) { LibraryAlbum = "Album " + i }).ToList();
            var session = new MusicSession(); var primary = new WindowsAudioPlayer(); var secondary = new WindowsAudioPlayer();
            var player = new MusicPlayer(session); player.AttachDecks(primary, secondary);
            NowPlayingControls.Start(player, session);
            player.UiActive = false; // Locked.
            Check(Shown is null && !Buttons.PlayCommand.Enabled && !Buttons.NextTrackCommand.Enabled, "An empty player shows a song");

            await player.PlayAsync(songs[0], songs);
            Check(Shown is { Title: "Song 0", Artist: "Artist 0", AlbumTitle: "Album 0", PlaybackDuration: 30, PlaybackRate: 1 }, "The first song: " + State);
            Check(Buttons.NextTrackCommand.Enabled && Buttons.PreviousTrackCommand.Enabled && Buttons.ChangePlaybackPositionCommand.Enabled, "A button is missing");
            session.Artwork["lock0"].SetResult("data:image/png;base64,AAAA");
            await Task.Yield();
            Check(Shown?.Artwork is not null, "The song's picture is missing");
            primary.Tick(24);
            Check(Shown is { Title: "Song 0", ElapsedPlaybackTime: 24 }, "The time did not follow the song: " + State);

            // The next song is made ready in the second player, takes over with a crossfade, and the first player is emptied.
            secondary.Tick(.1); await Task.Delay(90);
            Check(toolkitWrites.Contains("Song 1") && Shown?.Title == "Song 0", "Preparing the next song changed the lock screen: " + State);
            secondary.Tick(3.5); await Task.Delay(90); secondary.Tick(4); await Task.Delay(90);
            Check(player.Current?.Id == "lock1" && toolkitWrites.LastIndexOf("Song 0") > toolkitWrites.IndexOf("Song 1"), "The fixture did not empty the first player");
            Check(Shown is { Title: "Song 1", PlaybackDuration: 30, PlaybackRate: 1 } && Math.Abs(Shown.ElapsedPlaybackTime!.Value - secondary.Position) < 1.5,
                "After the song change the lock screen shows " + State);
            Check(Shown.Artwork is null, "The last song's picture stayed on the next song");

            // The buttons: pause, play, next, previous and the time bar.
            Buttons.PauseCommand.Press();
            Check(!player.Playing && Shown?.PlaybackRate == 0, "Pause: " + State);
            Buttons.TogglePlayPauseCommand.Press();
            Check(player.Playing && Shown?.PlaybackRate == 1, "Play: " + State);
            Buttons.NextTrackCommand.Press(); // Fades over, back into the first player.
            primary.Tick(.1); await Task.Delay(90); primary.Tick(3.5); await Task.Delay(90); primary.Tick(4); await Task.Delay(90);
            Check(player.Current?.Id == "lock2" && Shown?.Title == "Song 2" && Math.Abs(Shown.ElapsedPlaybackTime!.Value - primary.Position) < 1.5, "Next: " + State);
            session.Artwork["lock1"].SetResult("data:image/png;base64,AAAA");
            await Task.Yield();
            Check(Shown.Artwork is null, "A late picture of a skipped song was shown");
            Buttons.ChangePlaybackPositionCommand.Press(12);
            Check(player.Position == 12 && Math.Abs(Shown.ElapsedPlaybackTime!.Value - 12) < 1.5, "The time bar: " + State);
            session.Artwork["lock2"].SetResult("data:image/png;base64,AAAA");
            for (var i = 0; i < 20 && Shown.Artwork is null; i++) await Task.Delay(20);
            Check(Shown is { Title: "Song 2", Artwork: not null }, "The song's own picture is missing");
            Buttons.PreviousTrackCommand.Press(); await Task.Delay(90);
            Check(player.Current?.Id == "lock2" && player.Position < 1.5 && Shown.ElapsedPlaybackTime < 1.5, "Previous, twelve seconds into the song: " + State);
            player.FollowingHost = true; primary.Tick(1); secondary.Tick(1);
            Check(!Buttons.NextTrackCommand.Enabled && !Buttons.ChangePlaybackPositionCommand.Enabled && Buttons.PlayCommand.Enabled, "A Listen Together guest can skip");
            player.FollowingHost = false;
            await player.StopAsync();
            Check(Shown is null && !Buttons.PlayCommand.Enabled && !Buttons.NextTrackCommand.Enabled, "With nothing to play the lock screen still shows " + State);
        }
        finally { WindowsAudioPlayer.SourceChanged = null; }
    }
}

namespace Foundation { public sealed class NSData { public static NSData FromArray(byte[] bytes) => new(); } }
namespace UIKit { public sealed class UIImage { public (double, double) Size => (1, 1); public static UIImage? LoadFromData(Foundation.NSData data) => new(); } }
namespace MediaPlayer
{
    public enum MPRemoteCommandHandlerStatus { Success, CommandFailed, NoActionableNowPlayingItem }
    public class MPRemoteCommandEvent;
    public sealed class MPChangePlaybackPositionCommandEvent(double seconds) : MPRemoteCommandEvent { public double PositionTime => seconds; }
    public sealed class MPRemoteCommand
    {
        private Func<MPRemoteCommandEvent, MPRemoteCommandHandlerStatus>? target;
        public bool Enabled { get; set; }
        public void AddTarget(Func<MPRemoteCommandEvent, MPRemoteCommandHandlerStatus> handler) => target = handler;
        public void Press(double? seconds = null)
        {
            if (!Enabled || target!(seconds is { } at ? new MPChangePlaybackPositionCommandEvent(at) : new MPRemoteCommandEvent()) != MPRemoteCommandHandlerStatus.Success)
                throw new Exception("The lock screen button did not work");
        }
    }
    public sealed class MPRemoteCommandCenter
    {
        public static MPRemoteCommandCenter Shared { get; } = new();
        public MPRemoteCommand PlayCommand { get; } = new();
        public MPRemoteCommand PauseCommand { get; } = new();
        public MPRemoteCommand TogglePlayPauseCommand { get; } = new();
        public MPRemoteCommand NextTrackCommand { get; } = new();
        public MPRemoteCommand PreviousTrackCommand { get; } = new();
        public MPRemoteCommand ChangePlaybackPositionCommand { get; } = new();
        public MPRemoteCommand SeekBackwardCommand { get; } = new();
    }
    public sealed class MPMediaItemArtwork((double, double) size, Func<(double, double), UIKit.UIImage> picture) { public UIKit.UIImage Picture => picture(size); }
    public sealed class MPNowPlayingInfo
    {
        public string? Title { get; set; } public string? Artist { get; set; } public string? AlbumTitle { get; set; } public bool IsLiveStream { get; set; }
        public double? PlaybackDuration { get; set; } public double? ElapsedPlaybackTime { get; set; } public double? PlaybackRate { get; set; }
        public MPMediaItemArtwork? Artwork { get; set; }
    }
    public sealed class MPNowPlayingInfoCenter { public static MPNowPlayingInfoCenter DefaultCenter { get; } = new(); public MPNowPlayingInfo? NowPlaying { get; set; } }
}
