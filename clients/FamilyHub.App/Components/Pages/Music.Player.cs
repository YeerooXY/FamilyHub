using FamilyHub.App.Services;
using FamilyHub.Client.Core;
using Microsoft.AspNetCore.Components;
using Microsoft.JSInterop;

namespace FamilyHub.App.Components.Pages;

public partial class Music
{
    // Pause appears only once audio is playing; preparing a song keeps the play icon with a loading state.
    private bool ShowPause => Player.RemoteActive ? Player.RemotePlaying : (Player.Playing || Player.Seeking) && Player.PlaybackRequested && !Player.Preparing;
    private string PlaybackButtonLabel => Player.FollowingHost
        ? L[Together.LocallyPaused ? "Resume live session" : "Pause only for me"].Value
        : Player.RemoteActive ? Player.RemotePlaying ? L["Pause on {0}", Player.RemoteDeviceName ?? ""].Value : L["Play on this device"].Value
        : L[ShowPause ? "Pause" : "Play"].Value;
    private async Task<bool> TakeOverFromBar(PlaybackDevice device)
    {
        error = await Connection.ChooseAsync(device.Id, Session.DeviceId);
        StateHasChanged();
        return error is null;
    }
    private async Task QueueTrack(MusicTrack track)
    {
        if (Player.FollowingHost) { error = "The host controls the queue. Leave Listen Together to choose your own music."; return; }
        string? device;
        try { device = Player.RemoteActive || Player.RemotePeek ? await Player.QueueSongsAsync([track]) : null; }
        catch (Exception exception) { error = NoticeText.Error(exception, "The song could not be queued. Try again."); return; }
        if (device is not null) { await JS.InvokeVoidAsync("FamilyHubNotices.toast", L["{0} queued on {1}.", track.Title, device].Value); return; }
        var position = Player.AddToQueue(track) - Player.QueueIndex;
        var message = position <= 1 ? $"{track.Title} queued next." : $"{track.Title} queued after {position - 1} songs.";
        await JS.InvokeVoidAsync("FamilyHubNotices.toast", message);
    }
    // On a phone the mini player opens the full-screen Now Playing; on desktop it opens the queue.
    private async Task PlayerArea()
    {
        if (Player.Current is null) { await QuickStart(); return; }
        if (!playerExpanded && await PlaybackInterop.InvokeOrAsync(JS, "familyhub.isPhone", false)) { playerExpanded = true; pendingFocus = "player-collapse"; return; }
        await OpenQueueFromPlayer();
    }
    private bool playerExpanded;
    private void CollapsePlayer() { playerExpanded = false; lyricsOpen = lyricsReopenSheet = false; pendingFocus = "show-queue"; }
    private bool lyricsOpen, lyricsAvailable;
    private async Task LyricsAvailabilityChanged(bool available)
    {
        if (!available) await PlaybackInterop.TryInvokeVoidAsync(JS, "familyhub.focusIfWithin", "#sheet-lyrics", "listen-together");
        lyricsAvailable = available;
    }
    private void OpenLyricsFromSheet() { playerToolsOpen = false; SetLyricsOpen(true); }
    // Lyrics keep the player bar in view: a phone's Now Playing sheet folds to the mini player while
    // lyrics are open and comes back when they close.
    private bool lyricsReopenSheet;
    private void SetLyricsOpen(bool open)
    {
        if (open && !lyricsOpen) { lyricsReopenSheet = playerExpanded; playerExpanded = false; playerToolsOpen = false; }
        else if (!open && lyricsOpen && lyricsReopenSheet) { playerExpanded = true; lyricsReopenSheet = false; }
        lyricsOpen = open;
    }
    private async Task OpenQueueFromSheet() { playerToolsOpen = false; await OpenQueueFromPlayer(); }
    private async Task OpenQueueFromPlayer() { playerExpanded = false; await Navigate("Queue"); }
    private MusicPlayerBar? playerBar;
    private bool playerToolsOpen, refreshPlayerSongActions;
    private void AddFromPlayerSheet(MusicTrack song)
    {
        playerToolsOpen = false;
        OpenPlaylistPicker((song, "player-more"));
    }
    private async Task TogglePlayerTools()
    {
        if (playerToolsOpen) { await ClosePlayerTools(); return; }
        playerToolsOpen = refreshPlayerSongActions = true;
        pendingFocus = "player-options-close";
    }
    private async Task ClosePlayerTools() { playerToolsOpen = false; await PlaybackInterop.TryInvokeVoidAsync(JS, "familyhub.focusVisible", "player-more", "show-queue"); }
    private Task TogglePlayback() => Player.FollowingHost ? Together.ToggleLocalPauseAsync() : Player.Current is null && !Player.RemoteActive ? QuickStart() : RunPlayback(Player.ToggleAsync);
    private Task QuickStart() => RunPlaybackAt(async requestedAt =>
    {
        var tracks = Player.Queue.Count > 0 ? Player.Queue.ToList() : Session.QuickPlayQueue();
        if (tracks.Count == 0) throw new InvalidOperationException("Add songs to your library or download music to use Quick play.");
        await Player.PlayAsync(tracks[0], tracks, source: "auto_dj", requestedAt: requestedAt);
    });
    private double unmutedVolume = 1;
    private MusicTrack? NextTrack => Player.QueueIndex + 1 < Player.Queue.Count ? Player.Queue[Player.QueueIndex + 1] : null;
    private async Task VolumeChanged(double value)
    {
        if (await ChangeThere(RemoteControls.Volume, device => Controls.SetVolumeAsync(device, value))) return;
        if (value > 0) unmutedVolume = value;
        await Player.SetVolumeAsync(value);
    }
    private async Task ToggleMute()
    {
        if (await ChangeThere(RemoteControls.Volume, Controls.ToggleMuteAsync)) return;
        if (Player.Volume > 0) { unmutedVolume = Player.Volume; await Player.SetVolumeAsync(0); }
        else await Player.SetVolumeAsync(unmutedVolume);
        await SavePlaybackPreferences();
    }
    private async Task ToggleRepeat()
    {
        if (await ChangeThere(RemoteControls.Repeat, Controls.ToggleRepeatAsync)) return;
        Player.RepeatMode = QueueSongs.NextRepeat(Player.RepeatMode); await SavePlaybackPreferences();
    }
    private async Task ToggleShuffle()
    {
        if (await ChangeThere(RemoteControls.Shuffle, Controls.ToggleShuffleAsync)) return;
        Player.ToggleShuffle(); await SavePlaybackPreferences();
    }
    // While this device controls another one, volume, shuffle and repeat are that device's: true when the press was for it.
    private async Task<bool> ChangeThere(string what, Func<PlaybackDevice, Task<bool>> change)
    {
        if (!Player.RemoteActive) return false;
        if (Player.RemoteDevice is not { } device) return true;
        if (!device.Takes(what)) await JS.InvokeVoidAsync("FamilyHubNotices.toast", L[RemoteControls.WhyNot(device, what), device.Name].Value);
        else if (!await change(device)) Unreached(device.Name);
        return true;
    }
    private string? unreached;
    private void Unreached(string device)
    {
        error = unreached = L["The change did not reach {0}. Check that FamilyHub is open there and try again.", device].Value;
        StateHasChanged();
    }
    // The next press was taken: the message about the one before it is out of date.
    private void PressTaken(string device) => _ = InvokeAsync(() => { if (unreached is null || error != unreached) return; error = unreached = null; StateHasChanged(); });
    // The server took the press, and the device went quiet before it collected it. Connect says so itself while it is open.
    private void PressLost(string device) { if (connect?.IsOpen != true) _ = InvokeAsync(() => Unreached(device)); }
    private AudioOutputPicker? connect;
    private Task OpenConnect(string opener) => connect?.OpenAsync(opener) ?? Task.CompletedTask;
    private double SavedVolume => MusicPlayer.KeepsOwnVolume ? Session.PlaybackPreferences.Volume : Player.Volume;
    private Task SavePlaybackPreferences() => Player.RemoteActive ? Task.CompletedTask : Player.SavePreferencesAsync();
    private (string Server, string User, long Revision)? historyKey;
    private bool hasListeningHistory;
    private bool QuickPlayHasHistory
    {
        get
        {
            if (Player.Current is not null || Player.Preparing || Player.Queue.Count > 0) return false;
            var key = (Session.Server, Session.User, Session.HistoryRevision);
            if (historyKey is { } cached && cached == key) return hasListeningHistory;
            hasListeningHistory = Session.HasListeningHistory;
            historyKey = key;
            return hasListeningHistory;
        }
    }

    private (string Id, List<MusicPlaylist> Playlists, long Revision)? membershipKey;
    private bool songInPlaylist;
    private bool CurrentSongInPlaylist
    {
        get
        {
            if (Player.Current is not { } song) return false;
            var key = (Id: song.Id, Playlists: Session.Playlists, Revision: Session.PlaylistsEditRevision);
            if (membershipKey is { } cached && cached == key) return songInPlaylist;
            songInPlaylist = key.Playlists.Any(p => p.Tracks.Any(t => t.RecordingId == key.Id));
            membershipKey = key;
            return songInPlaylist;
        }
    }
    // The player reports progress five times a second. The seek bar and lyrics follow it
    // themselves; this page redraws only when something it shows changes.
    private object? playerState;
    private void PlayerChanged() => _ = InvokeAsync(async () =>
    {
        await TopUpQueue();
        var state = (Player.Current, Player.Playing, Player.Seeking, Player.PlaybackRequested, Player.Preparing, Player.CanSeek, Player.FollowingHost,
            Player.RemoteActive, Player.RemotePlaying, Player.RemoteDeviceName, Player.RemoteTrack?.Id, Player.RemotePeek, Player.Queue.Count, Player.QueueIndex, NextTrack?.Id, Player.Shuffle, Player.RepeatMode, Player.Volume, Player.AudioOutputId, Together.LocallyPaused);
        if (Equals(state, playerState)) return;
        if (Session.UiActive && Player.Current is not { Saved: true })
            await PlaybackInterop.TryInvokeVoidAsync(JS, "familyhub.focusIfWithin", ".player-tools .trim-request", "player-more");
        if (Session.UiActive && Player.Current is null)
            await PlaybackInterop.TryInvokeVoidAsync(JS, "familyhub.focusIfWithin", "#sheet-add-playlist,#sheet-queue,#sheet-lyrics", "listen-together");
        playerState = state; StateHasChanged();
    });
    // Android Back gives the open dialog or Settings the first chance to handle it.
    private async Task RunPlayback(Func<Task> action)
    {
        var version = ++playbackNoticeVersion;
        error = null; playbackRetry = null; searchFailed = false;
        if (Session.PlaybackMessage) Session.SetMessage("");
        try
        {
            try { await action(); }
            // A reconnect can replace the server connection under a running request; one retry uses the new one.
            catch (ObjectDisposedException) { await action(); }
        }
        catch (Exception exception)
        {
            if (version != playbackNoticeVersion) return;
            error = NoticeText.Error(exception, "Playback could not start. Try again.");
            playbackRetry = action;
        }
    }
    private Task RunPlaybackAt(Func<long, Task> action, long? originalRequest = null)
    {
        originalRequest ??= MusicPlayer.PlaybackTimestamp();
        return RunPlayback(() =>
        {
            var requestedAt = originalRequest ?? MusicPlayer.PlaybackTimestamp();
            originalRequest = null;
            return action(requestedAt);
        });
    }
    private Task PlayRow(MusicTrack track, List<MusicTrack> sequence, int? position) => view == "Album" && position is { } albumPosition
        ? Session.Connected || Session.LocalPath(track) is not null ? PlayAlbum(albumPosition) : Task.CompletedTask
        : view == "Search" ? PlaySearchResult(track) :
        RunPlaybackAt(requestedAt => Player.PlayAsync(track, sequence, position, source: "library", requestedAt: requestedAt));
    private QueueFeed? queueFeed;
    private object? fedQueue;
    private Task PlayQuick(QuickPlayLaunch launch) => RunPlaybackAt(requestedAt =>
    {
        var playing = Player.PlayAsync(launch.Tracks[0], launch.Tracks, source: "quick_play", requestedAt: requestedAt, list: new() { GoesOn = false });
        FeedQueue(launch.Feed);
        return playing;
    });
    // The music never ends: when few songs are left the feed adds the next batch to the queue it was started for (Quick play,
    // the radio of a song, or similar songs after any other list), and it stops as soon as the listener plays another list.
    private void FeedQueue(QueueFeed feed)
    {
        if (!ReferenceEquals(feed, queueFeed)) queueFeed?.Stop();
        queueFeed = feed;
        fedQueue = Player.QueueIdentity;
        Player.QueueIdentity.Radio = true;
        _ = TopUpQueue();
    }
    private bool ListEnding => Player.QueueIdentity.GoesOn && Player.Autoplay && Player.RepeatMode == "off"
        && Player.Queue.Count - Player.QueueIndex - 1 <= QueueFeed.ListEnd;
    private async Task TopUpQueue()
    {
        if (Player.Current is null || Player.FollowingHost || Player.RemoteActive) return;
        if (!ReferenceEquals(fedQueue, Player.QueueIdentity)) { queueFeed?.Stop(); queueFeed = null; }
        if (queueFeed is not { } feed)
        {
            if (!Player.GoingOn || !Session.Connected) return;
            var seeds = new RadioSeeds();
            // A radio that came back after a restart, or moved here from another device, goes on from the songs it has.
            if (Player.QueueIdentity.Radio) seeds.Add(Player.Queue);
            // Any other list goes on with songs like its last ones (24 Dec 2026: "Recently played" holds six songs, and the
            // music stopped after the sixth).
            else if (ListEnding) { Player.QueueIdentity.Extended = true; seeds.Add(Player.Queue.Reverse()); }
            else return;
            KeepRadioGoing(seeds);
            return;
        }
        if (feed.Busy || Player.Queue.Count - Player.QueueIndex - 1 > QueueFeed.LowWater) return;
        await feed.FillAsync(songs =>
        {
            if (musicDisposed || Player.FollowingHost || Player.RemoteActive
                || !ReferenceEquals(feed, queueFeed) || !ReferenceEquals(fedQueue, Player.QueueIdentity)) return;
            foreach (var track in songs)
                if (Player.Queue.All(queued => queued.Id != track.Id)) Player.AddToQueue(track, manual: false);
            // The last song may have ended while these were on their way.
            _ = ContinuePreparedQueue(Player.UserPlaybackRevision);
        });
    }
    private Task PlayHomeTracks((IEnumerable<MusicTrack> Tracks, long RequestedAt) play) =>
        PlayPlaylist(play.Tracks, "library", play.RequestedAt);
    private Task PlayPlaylist(IEnumerable<MusicTrack> tracks, string source, long? originalRequest = null,
        MusicPlaylist? follow = null, List<int>? positions = null, MusicPlayer.PlayingList? list = null) => RunPlaybackAt(async requestedAt =>
    {
        var available = Session.Connected ? tracks as List<MusicTrack> ?? tracks.ToList() : tracks.Where(t => Session.LocalPath(t) is not null).ToList();
        if (available.Count == 0) throw new InvalidOperationException("No playable recordings are available. Download songs while connected.");
        // Shuffle starts at a random song but keeps the list's order; the player picks each next song
        // at random, so turning shuffle off continues in playlist order from the current song.
        if (Player.Shuffle) { var start = Random.Shared.Next(available.Count); available = available.Skip(start).Concat(available.Take(start)).ToList(); }
        var identity = AppearanceKey;
        // Songs of the playlist that are still being prepared come before similar ones.
        var following = follow is not null && positions is not null && Session.Connected;
        var playing = list ?? new() { GoesOn = !following };
        await Player.PlayAsync(available[0], available, source: source, requestedAt: requestedAt, list: playing);
        if (following) _ = FollowPlaylistPreparation(follow!, positions!, available, playing, identity);
    }, originalRequest);
}
