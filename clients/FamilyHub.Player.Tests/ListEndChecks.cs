using FamilyHub.App.Services;
using FamilyHub.Client.Core;

// After the last song of any list the music goes on with similar songs. They wait behind the list's own songs, leave when the
// list itself goes on, and are recorded as the app's choice.
internal static class ListEndChecks
{
    private static void Check(bool ok, string message) { if (!ok) throw new Exception(message); }
    private static List<MusicTrack> Songs(string kind, int count) =>
        [.. Enumerable.Range(0, count).Select(i => new MusicTrack(kind + i, kind + " song " + i, kind + " artist"))];
    private static string Ids(IEnumerable<MusicTrack> tracks) => string.Join(' ', tracks.Select(track => track.Id));

    private static void Listen() { for (var i = 0; i < 4; i++) WindowsAudioPlayer.Last!.Tick(.5); }

    // A list of three on its last song, with two similar songs behind it, as the Music page adds them.
    private static async Task<(MusicSession Session, MusicPlayer Player)> EndingAsync(bool atHome = false)
    {
        var session = new MusicSession { Stream = atHome, HomeConnection = atHome }; var player = new MusicPlayer(session);
        player.AttachDecks(new WindowsAudioPlayer(), atHome ? new WindowsAudioPlayer() : null);
        var own = Songs("own", 3);
        await player.PlayAsync(own[2], own, 2, source: "playlist:mine");
        Extend(player);
        return (session, player);
    }

    private static void Extend(MusicPlayer player, int count = 2)
    {
        player.QueueIdentity.Radio = player.QueueIdentity.Extended = true;
        foreach (var song in Songs("like", count)) player.AddToQueue(song, manual: false);
    }

    public static async Task RunAsync()
    {
        var (session, player) = await EndingAsync();
        Check(Ids(player.Queue) == "own0 own1 own2 like0 like1" && Ids(player.Queue.Where(player.IsSimilar)) == "like0 like1", "Similar songs did not follow the list");
        Listen(); await player.NextAsync();
        Listen(); player.AddToQueue(Songs("queued", 1)[0]); await player.NextAsync();
        Listen(); await player.NextAsync();
        Listen(); await player.StopAsync();
        Check(string.Join(' ', session.Events.Select(e => e.Id + ":" + e.Source)) == "own2:playlist:mine like0:auto_dj queued0:queue like1:auto_dj",
            "The plays after the end of a playlist were recorded as " + string.Join(' ', session.Events.Select(e => e.Id + ":" + e.Source)));

        // Repeat, pressed on the last song: the list starts again, and what was looked up for its end no longer belongs to it.
        (_, player) = await EndingAsync();
        var list = player.QueueIdentity;
        player.RepeatMode = "all";
        Check(Ids(player.Queue) == "own0 own1 own2" && !ReferenceEquals(list, player.QueueIdentity) && !player.QueueIdentity.Radio, "Repeat kept the similar songs");
        await player.NextAsync();
        Check(player.Current?.Id == "own0", "A repeated list did not start again");
        (_, player) = await EndingAsync();
        player.AddToQueue(Songs("queued", 1)[0]); await player.NextAsync(); player.RepeatMode = "all";
        Check(Ids(player.Queue) == "own0 own1 own2 queued0", "Repeat, pressed on a queued song after the list, kept the similar songs");
        (_, player) = await EndingAsync();
        await player.NextAsync(); list = player.QueueIdentity; player.RepeatMode = "all";
        Check(Ids(player.Queue) == "own0 own1 own2 like0 like1" && ReferenceEquals(list, player.QueueIdentity), "Repeat dropped the similar songs while one was playing");

        // Shuffle on starts the list again, shuffle off follows its order again; both end in new similar songs later.
        (_, player) = await EndingAsync();
        player.ToggleShuffle();
        Check(Ids(player.Queue.OrderBy(track => track.Id)) == "own0 own1 own2" && player.QueueIndex == 0 && player.Current?.Id == "own2", "Shuffle mixed similar songs into the list");
        for (var i = 0; i < 2; i++) await player.NextAsync();
        Extend(player);
        player.ToggleShuffle();
        Check(Ids(player.Queue) == "own0 own1 own2" && !player.QueueIdentity.Extended, "Turning shuffle off did not give the list's own order back");
        (_, player) = await EndingAsync();
        await player.NextAsync(); player.ToggleShuffle(); player.ToggleShuffle();
        Check(player.Queue.Count == 5 && player.Current?.Id == "like0" && player.QueueIdentity.Extended, "Shuffle lost songs while a similar one was playing");

        // Shuffled lists play all of their own songs first, whether the next one is chosen at the change or prepared before it.
        for (var run = 0; run < 60; run++)
        {
            var own = Songs("own", 6);
            player = new MusicPlayer(new MusicSession()) { AutoDj = false };
            player.AttachDecks(new WindowsAudioPlayer(), run % 2 == 0 ? new WindowsAudioPlayer() : null);
            player.ToggleShuffle();
            await player.PlayAsync(own[run % 6], own, run % 6);
            for (var i = 0; i < 2; i++) await player.NextAsync();
            Extend(player, 5);
            // A song tapped in the queue starts a new pass: the list's own songs still come first.
            if (run % 3 == 0) await player.PlayAsync(player.Queue[1], player.Queue.ToList(), 1);
            Check(player.QueueIdentity.Similar.Count == 5, "A song chosen from the queue lost the similar songs");
            while (player.QueueIndex < 5) await player.NextAsync();
            Check(player.Queue.Take(6).All(track => !player.IsSimilar(track)) && player.Queue.Skip(6).All(player.IsSimilar), "Shuffle played a similar song before the list was over: " + Ids(player.Queue));
            await player.NextAsync();
            Check(player.IsSimilar(player.Current!), "The list did not go on with a similar song");
        }

        // A prepared recording takes the entry's place in the queue and stays a similar song, also once it plays.
        (session, player) = await EndingAsync(atHome: true);
        await player.SeekAsync(16);
        for (var wait = 0; wait < 50 && !player.Queue[3].Saved; wait++) await Task.Delay(10);
        Check(session.PrefetchRequests == 1 && player.Queue[3] is { Id: "like0", Saved: true } && player.IsSimilar(player.Queue[3]), "The prepared recording is no longer a similar song");
        player.AutoDj = false; await player.NextAsync();
        Check(player.Current?.Id == "like0" && player.IsSimilar(player.Current) && player.IsSimilar(player.Queue[player.QueueIndex]), "The playing recording is no longer a similar song");

        // Next on the last song, before similar songs are here: the first one starts when it arrives, unless the listener went on differently.
        foreach (var (paused, remote) in new[] { (false, false), (true, false), (false, true), (true, true) })
        {
            player = new MusicPlayer(new MusicSession()); player.Attach(new());
            var own = Songs("own", 1);
            await player.PlayAsync(own[0], own);
            if (remote) await player.ApplyRemoteControlAsync(new() { Action = "next" }); else await player.NextAsync();
            Check(player.Current?.Id == "own0" && player.Playing, "Next stopped the last song");
            if (paused) await player.ToggleAsync();
            Extend(player);
            await player.ContinueQueueAsync(player.UserPlaybackRevision);
            Check(player.Current?.Id == (paused ? "own0" : "like0") && player.Playing != paused, paused ? "A paused song went on by itself" : "Next was forgotten");
            await player.ContinueQueueAsync(player.UserPlaybackRevision);
            Check(player.Current?.Id == (paused ? "own0" : "like0"), "One press of Next skipped two songs");
        }
        player = new MusicPlayer(new MusicSession()); player.Attach(new());
        await player.PlayAsync(Songs("own", 1)[0]);
        WindowsAudioPlayer.Last!.RaiseEnded(); await Task.Yield();
        Extend(player);
        await player.ContinueQueueAsync(player.UserPlaybackRevision);
        Check(player.Current?.Id == "like0" && player.Playing, "A list that had ended did not go on");

        // The next song starts by itself only for a while after the end, and never over a last song that was played again.
        foreach (var (minutes, action) in new (int, string)[] { (9, ""), (11, ""), (0, "play"), (0, "pause"), (0, "seek"), (0, "remote play"), (0, "remote pause") })
        {
            player = new MusicPlayer(new MusicSession()); player.Attach(new());
            await player.PlayAsync(Songs("own", 1)[0]);
            WindowsAudioPlayer.Last!.RaiseEnded(); await Task.Yield();
            player.waitingSince -= TimeSpan.FromMinutes(minutes);
            if (action == "seek") await player.SeekAsync(3);
            else if (action.StartsWith("remote ")) await player.ApplyRemoteControlAsync(new() { Action = action[7..] });
            else if (action.Length > 0) await player.SetTransportPlayingAsync(action == "play");
            Extend(player);
            await player.ContinueQueueAsync(player.UserPlaybackRevision);
            Check(player.Current?.Id == (minutes == 9 ? "like0" : "own0") && player.Playing == (minutes == 9 || action.EndsWith("play")) && player.GoingOn == player.Playing,
                $"After {minutes} minutes and '{action}' the player shows {player.Current?.Id}, playing {player.Playing}");
        }

        // The page's own mark for a list travels with it, and a song that cannot play gives the earlier list back.
        session = new MusicSession(); player = new MusicPlayer(session); player.Attach(new());
        var mine = new MusicPlayer.PlayingList { GoesOn = false };
        await player.PlayAsync(Songs("own", 1)[0], list: mine);
        Check(ReferenceEquals(player.QueueIdentity, mine), "The list lost its mark");
        session.FailPlayback = true;
        try { await player.PlayAsync(Songs("other", 1)[0], list: new()); } catch (IOException) { }
        Check(ReferenceEquals(player.QueueIdentity, mine), "A failed play kept the list that never started");
        session.FailPlayback = false;
        await player.PlayAsync(Songs("own", 1)[0]);
        Check(ReferenceEquals(player.QueueIdentity, mine), "The same list, played again, became another one");
        var radio = new MusicPlayer.PlayingList { GoesOn = false };
        Check(player.ReplaceUpcoming("own0", Songs("like", 2), list: radio) && ReferenceEquals(player.QueueIdentity, radio) && !player.Queue.Any(player.IsSimilar),
            "New upcoming songs did not take their list's mark");
    }
}
