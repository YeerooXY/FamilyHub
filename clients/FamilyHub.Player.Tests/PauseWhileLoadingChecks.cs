using FamilyHub.App.Services;
using FamilyHub.Client.Core;

// Pause and Stop while the next song still loads (31 Dec 2026): the song before it sounds on until then, and a next song that is
// missing on the server is skipped. Neither may play on after the press, here or from another device.
internal static class PauseWhileLoadingChecks
{
    private static void Check(bool ok, string message) { if (!ok) throw new Exception(message); }
    private static readonly List<MusicTrack> Songs = [.. new[] { "first", "second", "third" }.Select(id => new MusicTrack(id, "Song " + id, "Artist"))];

    // The first song plays, and the second one is on its way from the server.
    private static async Task<(MusicSession Session, MusicPlayer Player, WindowsAudioPlayer Deck, Task Next)> LoadingAsync(bool remote, int songs = 3)
    {
        var session = new MusicSession(); var player = new MusicPlayer(session); var deck = new WindowsAudioPlayer();
        player.AttachDecks(deck, null);
        await player.PlayAsync(Songs[0], Songs.Take(songs)); session.Delay = true;
        var next = remote ? player.ApplyRemoteControlAsync(new() { Action = "next" }) : player.NextAsync();
        Check(deck.Playing && player.Current?.Id == "second" && player.Preparing, "The first song did not sound on while the second one loads");
        return (session, player, deck, next);
    }

    public static async Task RunAsync()
    {
        foreach (var press in new[] { "here", "pause", "stop" })
        {
            Task Press(MusicPlayer player) => press == "here" ? player.ToggleAsync() : player.ApplyRemoteControlAsync(new() { Action = press });

            var (session, player, deck, next) = await LoadingAsync(press != "here");
            await Press(player);
            Check(!deck.Playing && !player.PlaybackRequested && !player.NotificationPlayback.Playing && !player.NotificationPlayback.Preparing, press + ": the song before it sounds on");
            session.Complete(0); await next;
            Check(player.Current?.Id == "second" && !player.Playing && !player.PlaybackRequested, press + ": the next song started by itself");
            await player.ToggleAsync();
            Check(player.Playing && player.Current?.Id == "second", press + ": Play did not start it");

            // The second song is missing, after a Next from another device: the third one takes its place, silent.
            (session, player, deck, next) = await LoadingAsync(remote: true);
            await Press(player);
            var wanted = false; player.Changed += () => wanted |= player.PlaybackRequested || player.Playing;
            session.Fail(0, new FamilyHubApiException(404));
            for (var i = 0; i < 20 && session.DownloadRequests < 2; i++) await Task.Delay(5);
            session.Complete(1); await next;
            Check(!wanted && player.Current?.Id == "third" && !player.Playing, press + ": skipping a missing song started the music again");

            // There is no third one: back to the first song, silent.
            (session, player, deck, next) = await LoadingAsync(remote: true, songs: 2);
            await Press(player);
            wanted = false; player.Changed += () => wanted |= player.PlaybackRequested || player.Playing;
            session.Fail(0, new FamilyHubApiException(404));
            try { await next; } catch (FamilyHubApiException) { }
            Check(!wanted && player.Current?.Id == "first" && !player.Playing, press + ": a missing last song started the music again");
        }

        // The other way round: Play, pressed while it loads, counts for the song that takes its place.
        var (again, one, _, loading) = await LoadingAsync(remote: true);
        await one.ToggleAsync(); await one.ToggleAsync();
        again.Fail(0, new FamilyHubApiException(410));
        for (var i = 0; i < 20 && again.DownloadRequests < 2; i++) await Task.Delay(5);
        again.Complete(1); await loading;
        Check(one.Current?.Id == "third" && one.Playing, "Play, pressed while the song loads, was forgotten");
    }
}
