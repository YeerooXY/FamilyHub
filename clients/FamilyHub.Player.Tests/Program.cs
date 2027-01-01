using FamilyHub.App.Services;
using FamilyHub.Client.Core;

static void Check(bool condition, string message) { if (!condition) throw new Exception(message); }
static (MusicSession Session, MusicPlayer Player) Setup()
{
    var session = new MusicSession(); var player = new MusicPlayer(session); player.Attach(new()); return (session, player);
}
await ListEndChecks.RunAsync();
await LockScreenChecks.RunAsync();
await PauseWhileLoadingChecks.RunAsync();
var tracks = Enumerable.Range(0, 8).Select(i => new MusicTrack(i % 2 == 0 ? "duplicate" : $"id{i}", $"Occurrence {i}", "Artist")).ToList();
{
    var session = new MusicSession();
    var player = new MusicPlayer(session) { AutoDj = false };
    var audio = new WindowsAudioPlayer { LocalDuration = 145 };
    player.AttachDecks(audio, null);
    var next = tracks[3] with { Duration = 138 };
    await player.PlayAsync(tracks[1], [tracks[1], next]);
    audio.PendingSeek = new();
    var oldSeek = player.SeekAsync(144.9);
    session.Delay = true;
    audio.RaiseEnded();
    Check(player.Current == next && player.Preparing && !player.Seeking && player.Position == 0 && player.Duration == 138,
        "Seeking to the end left the next song with the old seek or duration");
    session.Complete(0);
    audio.Tick(.25);
    Check(player.Playing && player.PlaybackRequested && !player.Preparing, "Next song remained stuck preparing");
    audio.PendingSeek.SetResult();
    await oldSeek;
    Check(player.Current == next && player.Playing && player.Position == .25, "A late seek completion disturbed the next song");
}
{
    var (_, player) = Setup();
    await player.PlayAsync(tracks[1], source: "radio");
    player.ToggleShuffle();
    player.AddToQueue(tracks[3], manual: false);
    player.AddToQueue(tracks[5], manual: false);
    player.ToggleShuffle();
    Check(player.Queue.Select(track => track.Id).SequenceEqual(new[] { tracks[1].Id, tracks[3].Id, tracks[5].Id }),
        "Turning shuffle off dropped asynchronously queued radio songs");
}
{
    var (session, player) = Setup();
    var requestedAt = MusicPlayer.PlaybackTimestamp() - 30 * System.Diagnostics.Stopwatch.Frequency;
    await player.PlayAsync(tracks[0], requestedAt: requestedAt);
    var native = WindowsAudioPlayer.Last!;
    var action = session.Stages.Single(entry => entry.Stage == "play").Action;
    Check(session.Stages.Contains((action, "kept_download")) && session.CacheReads == 0,
        "A verified kept download should bypass the playback cache");
    native.Tick(0);
    Check(!session.Stages.Contains((action, "position_advanced")), "A playing state without progress was reported as startup");
    native.Tick(2);
    Check(!session.Stages.Contains((action, "position_advanced")), "An instant segment-sized jump was reported as startup");
    await player.SeekAsync(19);
    native.Tick(0);
    Check(!session.Stages.Contains((action, "position_advanced")), "A seek was reported as startup");
    await player.SetVolumeAsync(0);
    native.Tick(.25); native.Tick(.25);
    await player.SetVolumeAsync(1);
    native.Tick(0);
    Check(!session.Stages.Contains((action, "position_advanced")), "Muted progress was reported as audible startup");
    native.Tick(.25);
    Check(session.StageTimes[(action, "play")] == 0 && session.StageTimes[(action, "position_advanced")] >= 30_000,
        "Startup timing excluded time spent before the player received the track");
}
for (var run = 0; run < 30; run++)
{
    var session = new MusicSession(); var player = new MusicPlayer(session);
    player.AttachDecks(new WindowsAudioPlayer(), new WindowsAudioPlayer());
    player.AutoDj = false; await player.PlayAsync(tracks[0], tracks); player.ToggleShuffle();
    await Task.Delay(10);
    var expected = player.Queue[player.QueueIndex + 1]; var order = player.Queue.ToArray();
    await player.SeekAsync(4); await player.SeekAsync(17); await player.SeekAsync(2);
    Check(player.Queue.SequenceEqual(order), "Seeking reshuffled Up next");
    await player.NextAsync(); Check(player.Current!.Title == expected.Title, "Next did not play the displayed Up next after seeking");
}
for (var run = 0; run < 100; run++)
{
    var (session, player) = Setup();
    await player.PlayAsync(tracks[0], tracks); player.ToggleShuffle();
    var heard = new List<MusicTrack> { player.Current! };
    for (var i = 1; i < tracks.Count; i++)
    {
        await player.NextAsync();
        Check(player.QueueIndex == i, "Next did not advance exactly one occurrence");
        Check(player.Queue.Take(i).SequenceEqual(heard), "Shuffle changed played history");
        heard.Add(player.Current!);
    }
    Check(heard.Select(t => t.Title).Order().SequenceEqual(tracks.Select(t => t.Title).Order()), "Lost or repeated a queue occurrence");
    await player.NextAsync(); Check(player.QueueIndex == tracks.Count - 1, "Queue did not stop at its end");
    player.ToggleShuffle(); await player.PlayAsync(tracks[0], tracks); await player.NextAsync();
    Check(player.Current == tracks[1], "Normal order changed");
    player.ToggleShuffle(); var (before, at) = (player.Queue.ToList(), player.QueueIndex); session.FailPlayback = true;
    try { await player.NextAsync(); throw new Exception("Expected playback failure"); } catch (IOException) { }
    Check(player.Queue.SequenceEqual(before) && player.QueueIndex == at, "Failed shuffle changed queue");
    Check(session.StageReasons[(session.Stages.Last(entry => entry.Stage == "play").Action, "failed")] == "io",
        "Playback failure diagnostics lost the load error category");
    await player.SetVolumeAsync(-5); Check(player.Volume == 0 && WindowsAudioPlayer.Last!.Volume == 0, "Volume minimum");
    await player.SetVolumeAsync(8); Check(player.Volume == 1 && WindowsAudioPlayer.Last!.Volume == 1, "Volume maximum");
    await player.SetVolumeAsync(.37); Check(player.Volume == .37 && WindowsAudioPlayer.Last!.Volume == .37, "Volume forwarding");
    try { await player.SetVolumeAsync(double.NaN); throw new Exception("Accepted NaN"); } catch (ArgumentOutOfRangeException) { }
}
{
    var (session, player) = Setup(); session.Delay = true;
    var first = player.PlayAsync(tracks[0], tracks);
    Check(player.Preparing && player.PlaybackRequested && player.Current == tracks[0], "Preparing selection not visible");
    await player.ToggleAsync(); Check(!player.PlaybackRequested, "Pause intent lost during preparation");
    session.Complete(0); await first;
    Check(!player.Preparing && !player.Playing && !WindowsAudioPlayer.Last!.PlaybackRequested, "Prepared song started after pause");
    var next = player.NextAsync(); session.Complete(1); await next;
    Check(player.Current == tracks[1] && !player.Playing && !player.PlaybackRequested, "Next while paused autoplayed");
    var previous = player.PreviousAsync(); session.Complete(2); await previous;
    Check(player.Current == tracks[0] && !player.PlaybackRequested, "Previous while paused autoplayed");
    var explicitPlay = player.PlayAsync(tracks[2], tracks, 2); session.Complete(3); await explicitPlay;
    Check(player.Playing && player.PlaybackRequested, "Explicit row selection did not play");
}
{
    var (session, player) = Setup(); session.Delay = true;
    var loading = player.PlayAsync(tracks[0], tracks);
    var revision = player.UserPlaybackRevision;
    Check(player.Preparing && player.ReplaceUpcoming(tracks[0].Id, [tracks[1]]),
        "A preparing seed must accept immediate local matches");
    player.AddToQueue(tracks[3], manual: false);
    Check(player.UserPlaybackRevision == revision && player.Queue.SequenceEqual([tracks[0], tracks[1], tracks[3]]),
        "Background additions must extend the queue without changing its user revision");
    session.Complete(0);
    await loading;
    Check(player.Queue.SequenceEqual([tracks[0], tracks[1], tracks[3]]), "Preparation erased the updated queue");
}
{
    var (_, player) = Setup();
    await player.PlayAsync(tracks[0]);
    var revision = player.UserPlaybackRevision;
    WindowsAudioPlayer.Last!.RaiseEnded();
    player.AddToQueue(tracks[1], manual: false);
    await player.ContinueQueueAsync(revision);
    Check(player.Current == tracks[1] && player.PlaybackRequested && player.UserPlaybackRevision == revision,
        "A completed playlist song should advance when preparation adds the next track");
    WindowsAudioPlayer.Last!.RaiseEnded();
    await player.StopAsync();
    player.AddToQueue(tracks[2], manual: false);
    await player.ContinueQueueAsync(revision);
    Check(player.Current is null && !player.PlaybackRequested, "A stopped playlist resumed from an old follower");
}
{
    // A radio tops up one list: skipping, adding and choosing inside it keep the list, another list replaces it.
    var (session, player) = Setup();
    await player.PlayAsync(tracks[0], tracks.Take(3));
    var list = player.QueueIdentity;
    player.AddToQueue(tracks[3], manual: false); player.AddToQueue(tracks[4]);
    await player.NextAsync(); await player.PreviousAsync();
    await player.PlayAsync(player.Queue[2], player.Queue.ToList(), 2);
    Check(ReferenceEquals(list, player.QueueIdentity), "Choosing a song from the queue must keep its radio");
    player.ToggleShuffle(); await player.NextAsync(); player.ToggleShuffle();
    Check(ReferenceEquals(list, player.QueueIdentity), "Shuffle must keep the radio");
    var length = player.Queue.Count;
    session.FailPlayback = true;
    try { await player.PlayAsync(tracks[5], [tracks[5]]); } catch (IOException) { }
    session.FailPlayback = false;
    Check(ReferenceEquals(list, player.QueueIdentity) && player.Queue.Count == length, "A song that cannot play gives the queue back to its radio");
    await player.PlayAsync(tracks[6], [tracks[6]]);
    var other = player.QueueIdentity;
    Check(!ReferenceEquals(list, other), "Another list must end the radio");
    other.Radio = true;
    var saved = player.CaptureResume()!;
    var (_, restarted) = Setup();
    restarted.RestoreResume(saved, tracks);
    Check(saved.Radio && restarted.QueueIdentity.Radio, "A radio became an ordinary list after a restart");
    await restarted.PlayAsync(tracks[1], [tracks[1]]);
    Check(!restarted.QueueIdentity.Radio && !restarted.CaptureResume()!.Radio, "An ordinary list was saved as a radio");
    Check(player.ReplaceUpcoming(tracks[6].Id, [tracks[7]]) && !ReferenceEquals(other, player.QueueIdentity), "New upcoming songs must end the radio before them");
    other = player.QueueIdentity;
    await player.StopAsync();
    Check(!ReferenceEquals(other, player.QueueIdentity), "Stop must end the radio");
}
{
    // A radio that ran for days outgrows the 1000 songs a saved queue holds.
    var (_, player) = Setup();
    var days = Enumerable.Range(0, 1500).Select(i => new MusicTrack("song" + i, "Song " + i, "Artist")).ToList();
    foreach (var (at, start) in new[] { (0, 0), (700, 500), (1499, 500) })
    {
        await player.PlayAsync(days[at], days, at);
        var saved = player.CaptureResume()!;
        Check(saved.TrackIds.Count == 1000 - Math.Max(0, start - 500) && saved.TrackIds[saved.Index] == days[at].Id, "A long queue was not saved around its current song");
    }
}
{
    var (session, player) = Setup(); await player.PlayAsync(tracks[0], tracks); session.Delay = true;
    var next1 = player.NextAsync(); var next2 = player.NextAsync(); var previous = player.PreviousAsync();
    Check(player.QueueIndex == 1 && player.Current == tracks[1], "Rapid navigation was dropped");
    session.Complete(2); await previous;
    session.Complete(1); session.Complete(0); await Task.WhenAll(next1, next2);
    Check(player.Current == tracks[1] && WindowsAudioPlayer.Last!.Title == tracks[1].Title && player.Playing, "Old preparation replaced latest selection");
    Check(session.Messages.Count == 0 && !player.Preparing, "Stale cancellation changed latest UI");
}
{
    var (session, player) = Setup(); session.Delay = true;
    var old = player.PlayAsync(tracks[0], tracks); var latest = player.PlayAsync(tracks[1], tracks);
    session.Fail(0); await old; session.Complete(1); await latest;
    Check(player.Current == tracks[1] && session.Messages.Count == 0, "Stale error escaped");
    var stopped = player.NextAsync(); await player.StopAsync(); session.Complete(2); await stopped;
    Check(player.Current is null && !player.Preparing && !player.Playing && player.Queue.Count == 0, "Stop allowed delayed playback");
}
{
    var (session, player) = Setup(); await player.PlayAsync(tracks[0], tracks); session.Delay = true;
    var timedOut = player.NextAsync();
    session.TimeOut(0);
    try { await timedOut; throw new Exception("Playback timeout was silent"); }
    catch (InvalidOperationException error) { Check(error.Message.Contains("Try playing it again"), "Missing timeout guidance"); }
    Check(!player.Preparing && player.QueueIndex == 0 && player.Queue.SequenceEqual(tracks), "Timeout lost the previous queue");
    var retry = player.PlayAsync(tracks[1], tracks);
    session.Complete(1); await retry;
    Check(player.Playing && player.QueueIndex == 1, "Playback could not recover after a timeout");
}
{
    var (session, player) = Setup(); await player.PlayAsync(tracks[0], tracks); session.Delay = true;
    var next = player.NextAsync(); WindowsAudioPlayer.Last!.RaiseEnded();
    Check(player.QueueIndex == 1, "Old ended event advanced during preparation");
    session.Complete(0); await next;
    await player.ToggleAsync(); WindowsAudioPlayer.Last!.RaiseEnded();
    Check(player.QueueIndex == 1 && !player.PlaybackRequested, "Ended event advanced paused selection");
}
{
    var session = new MusicSession { Stream = true, CanWarmPlayback = true };
    var primary = new WindowsAudioPlayer(); var standby = new WindowsAudioPlayer();
    var player = new MusicPlayer(session) { AutoDj = false };
    player.AttachDecks(primary, standby);
    var sequence = tracks.Take(3).Select(track => track with { Saved = true }).ToArray();
    await player.PlayAsync(sequence[0], sequence);
    // Advance both clocks past the player's two-second warm-up retry.
    await Task.Delay(2100);
    primary.Tick(24);
    Check(standby.Path?.StartsWith("https://") == true && !standby.Playing, "Wi-Fi did not open only the next track");
    standby.RaiseFailed();
    Check(primary.Playing && player.Current == sequence[0], "A standby stream failure stopped current playback");
    await player.NextAsync();
    Check(player.Current == sequence[1] && primary.Path == "fixture" && player.Playing, "The failed next stream did not recover from the cache");
    Check(session.Stages.Any(entry => entry.Stage == "next_stream_failed") && session.Stages.Any(entry => entry.Stage == "fallback_playing"),
        "Next-stream recovery was not logged");
    session.CanWarmPlayback = false;
    player.PlaybackNetworkChanged();
    primary.Tick(23);
    Check(standby.Path is null, "A metered connection opened a speculative stream");
    await player.NextAsync();
    Check(primary.Path?.StartsWith("https://") == true, "A later track inherited the failed next stream's fallback");
    primary.Tick(6);
    var action = session.Stages.Last(entry => entry.Stage == "play").Action;
    primary.RaiseFailed();
    for (var i = 0; i < 150 && !primary.Playing; i++) await Task.Delay(10);
    Check(player.Current == sequence[2] && primary.Path?.StartsWith("https://") == true && primary.StartedAt == 6,
        "Current stream recovery lost the track or playhead");
    Check(session.Stages.Contains((action, "stream_failed")) && session.Stages.Contains((action, "fallback_playing")),
        "Current stream recovery lost its action correlation");
    Check(!session.Stages.Contains((action, "fallback_position_advanced")), "A restored playhead was counted as fallback startup");
    primary.Tick(.25);
    Check(session.Stages.Contains((action, "fallback_position_advanced")), "Real progress after restoring the playhead was missed");
}
{
    var session = new MusicSession { Stream = true, HomeConnection = true };
    var primary = new WindowsAudioPlayer { StreamDuration = 40 };
    var standby = new WindowsAudioPlayer();
    var player = new MusicPlayer(session) { AutoDj = false };
    player.AttachDecks(primary, standby);
    var unsaved = tracks[1];
    await player.PlayAsync(tracks[0], [tracks[0], unsaved]);
    primary.Tick(14);
    Check(session.UpcomingDownloads.Count == 0, "Unsaved audio was requested before 15 seconds");
    primary.Tick(1);
    Check(session.PrefetchRequests == 1 && session.UpcomingDownloads.Single().Track.Id == unsaved.Id
        && standby.Path == "upcoming-cache" && !standby.Playing, "Home playback did not cache the unsaved next song at 15 seconds");
    Check(session.Observations.Any(row => row.Stage == "next_warmup_start")
        && session.Observations.Any(row => row.Stage == "next_warmup_finish"), "Warm-up timing was missed");
    await player.NextAsync();
    Check(player.Playing && standby.Path == "upcoming-cache" && session.StreamRequests == 1,
        "Starting the ready next song opened another stream");
}
{
    var session = new MusicSession { Stream = true, HomeConnection = true, DataSaver = true, DelayUpcoming = true };
    var primary = new WindowsAudioPlayer { StreamDuration = 120 };
    var standby = new WindowsAudioPlayer();
    var player = new MusicPlayer(session) { AutoDj = false };
    player.AttachDecks(primary, standby);
    var saved = tracks[1] with { Saved = true };
    var replacement = tracks[3] with { Saved = true };
    await player.PlayAsync(tracks[0], [tracks[0], saved]);
    primary.Tick(15);
    Check(session.UpcomingDownloads.Count == 0, "Data saver allowed a full warm-up download on Wi-Fi");
    session.DataSaver = false;
    session.HomeConnection = false;
    player.PlaybackNetworkChanged();
    primary.Tick(10);
    Check(session.UpcomingDownloads.Count == 0, "Cellular playback downloaded the next song");
    session.HomeConnection = true;
    player.PlaybackNetworkChanged();
    var old = session.UpcomingDownloads.Single();
    Check(old.Track == saved && session.PrefetchRequests == 0, "Saved audio started acquisition");
    Check(player.ReplaceUpcoming(tracks[0].Id, [replacement]), "The replacement queue was rejected");
    Check(old.Token.IsCancellationRequested && session.UpcomingDownloads.Count == 2
        && session.UpcomingDownloads[1].Track == replacement, "Changing the queue kept downloading the old song");
    var pending = session.UpcomingDownloads[1];
    await player.ToggleAsync();
    Check(pending.Token.IsCancellationRequested && standby.Path is null, "Pausing left a speculative download active");
}
{
    var session = new MusicSession { Stream = true, HomeConnection = true, CanWarmPlayback = true, CacheFreeBytes = 0 };
    var primary = new WindowsAudioPlayer { StreamDuration = 120 };
    var standby = new WindowsAudioPlayer();
    var player = new MusicPlayer(session) { AutoDj = false };
    player.AttachDecks(primary, standby);
    var outgoing = tracks[0] with { Duration = 120 };
    var saved = tracks[1] with { Saved = true };
    await player.PlayAsync(outgoing, [outgoing, saved]);
    Check(session.UpcomingDownloads.Single().Track == saved && standby.Path is null
        && session.Observations.Any(row => row.Stage == "next_warmup_failed"), "A saved song bypassed the cache limit");
    primary.Tick(113);
    Check(session.UpcomingDownloads.Count == 1 && standby.Path?.StartsWith("https://") == true,
        "A full cache prevented conservative stream preparation");
    standby.RaiseFailed();
    player.UiActive = false;
    primary.Tick(7);
    primary.RaiseEnded();
    Check(player.Current?.Id == saved.Id && primary.Path?.StartsWith("https://") == true && player.Playing,
        "Native end did not open the next stream directly after both warmup attempts failed");
}
{
    var session = new MusicSession { Stream = true, HomeConnection = true, DelayUpcoming = true };
    var primary = new WindowsAudioPlayer { StreamDuration = 120 };
    var player = new MusicPlayer(session) { AutoDj = false, UiActive = false };
    player.AttachDecks(primary, new WindowsAudioPlayer());
    var outgoing = tracks[0] with { Duration = 120 };
    var saved = tracks[1] with { Saved = true };
    await player.PlayAsync(outgoing, [outgoing, saved]);
    var pending = session.UpcomingDownloads.Single();
    var cacheReads = session.CacheReads;
    primary.Tick(120);
    primary.RaiseEnded();
    Check(pending.Token.IsCancellationRequested && session.CacheReads == cacheReads && session.StreamRequests == 2
        && player.Current?.Id == saved.Id && player.Playing, "Native end waited for an unfinished warmup");
}
{
    var session = new MusicSession { Stream = true };
    var primary = new WindowsAudioPlayer { StreamDuration = 180, LocalDuration = 180 };
    var player = new MusicPlayer(session);
    player.AttachDecks(primary, null);
    var preview = tracks[0] with { Duration = 180, PlaybackVersion = "preview-hls" };
    await player.PlayAsync(preview);
    primary.Tick(30);
    player.UiActive = false;
    primary.RaiseEnded();
    for (var i = 0; i < 150 && primary.StartedAt != 30; i++) await Task.Delay(10);
    Check(player.Current?.Id == preview.Id && primary.Path?.StartsWith("https://") == true && primary.StartedAt == 30,
        "An early preview end advanced the queue or restarted at zero");
    primary.Tick(2);
    primary.RaiseFailed(resetPosition: true);
    for (var i = 0; i < 500 && !primary.Playing; i++) await Task.Delay(10);
    Check(primary.Playing && primary.StartedAt == 32, "The second retry lost the last position after a native reset");
    primary.RaiseFailed(resetPosition: true);
    for (var i = 0; i < 1000 && !primary.Playing; i++) await Task.Delay(10);
    Check(primary.Playing && primary.StartedAt == 32, "The third retry lost the last position after a native reset");
    primary.RaiseFailed(resetPosition: true);
    Check(!player.PlaybackRequested && player.CaptureResume()?.Position == 32,
        "A terminal playback failure lost the last position");
    var attempt = session.Stages.First(entry => entry.Stage == "play").Action;
    Check(session.Observations.Contains((attempt, "background", 30)) &&
        session.Observations.Contains((attempt, "early_end", 30)) &&
        session.Observations.Contains((attempt, "interrupted", 32)),
        "Playback diagnostics lost the background, early end or terminal interruption position");
    session.Stream = false;
    await player.ToggleAsync();
    Check(player.Current?.Id == preview.Id && primary.StartedAt == 32,
        "Play after a terminal failure restarted the song at zero");
}
{
    // On Wi-Fi the two songs after the next one are kept on the device too, one at a time, after 30 seconds of play.
    var session = new MusicSession { Stream = true, HomeConnection = true };
    var primary = new WindowsAudioPlayer { StreamDuration = 180, LocalDuration = 180 };
    var player = new MusicPlayer(session);
    player.AttachDecks(primary, null);
    var list = Enumerable.Range(0, 5).Select(i => tracks[0] with { Id = "ahead-" + i, Duration = 180, Saved = true }).ToList();
    await player.PlayAsync(list[0], list);
    primary.Tick(10);
    await Task.Delay(50);
    Check(!session.UpcomingDownloads.Any(d => d.Track.Id is "ahead-2" or "ahead-3"), "Songs ahead downloaded before 30 seconds of play");
    primary.Tick(40);
    for (var i = 0; i < 200 && !session.UpcomingDownloads.Any(d => d.Track.Id == "ahead-3"); i++) await Task.Delay(10);
    var ids = session.UpcomingDownloads.Select(d => d.Track.Id).ToList();
    Check(ids.Contains("ahead-2") && ids.Contains("ahead-3") && !ids.Contains("ahead-4") && ids.IndexOf("ahead-2") < ids.IndexOf("ahead-3"),
        "The two songs after the next one were not kept on the device in order");
}
{
    // 8 Dec 2026: a locked phone lost its route and recovery kept reopening the stream until the song was skipped.
    var session = new MusicSession { Stream = true, HomeConnection = true };
    var primary = new WindowsAudioPlayer { StreamDuration = 180, LocalDuration = 180 };
    var player = new MusicPlayer(session);
    player.AttachDecks(primary, null);
    var song = tracks[0] with { Duration = 180, Saved = true };
    await player.PlayAsync(song);
    primary.Tick(40);
    for (var i = 0; i < 200 && !session.UpcomingDownloads.Any(d => d.Track.Id == song.Id); i++) await Task.Delay(10);
    Check(session.UpcomingDownloads.Any(d => d.Track.Id == song.Id), "The streaming song was not kept whole on Wi-Fi");
    session.CachedPaths[song.Id] = "kept-whole";
    primary.RaiseFailed(resetPosition: true);
    for (var i = 0; i < 500 && !(primary.Playing && primary.Path == "kept-whole"); i++) await Task.Delay(10);
    Check(primary.Path == "kept-whole" && primary.Playing && primary.StartedAt == 40,
        "Stream recovery reopened the stream instead of the whole copy kept on the device");
}
{
    var session = new MusicSession { Stream = true };
    session.StreamErrors.Enqueue(new FamilyHubApiException(503) { RetryAfter = TimeSpan.FromMilliseconds(550) });
    session.StreamErrors.Enqueue(new FamilyHubApiException(409));
    var primary = new WindowsAudioPlayer { StreamDuration = 180 };
    var player = new MusicPlayer(session);
    player.AttachDecks(primary, null);
    var restored = tracks[1] with { Duration = 180, Saved = true };
    player.RestoreResume(new() { TrackIds = [restored.Id], Index = 0, Position = 35 }, [restored]);
    var start = System.Diagnostics.Stopwatch.StartNew();
    await player.ToggleAsync();
    Check(player.Playing && player.Current?.Id == restored.Id && primary.StartedAt == 35
        && session.StreamRequests == 3 && session.RecordingRefreshes == 1 && start.ElapsedMilliseconds >= 2000,
        "The restored song did not start after retrying playback-info and refreshing the changed recording");
}
{
    var (session, player) = Setup();
    var restored = tracks[1] with { Duration = 180 };
    player.RestoreResume(new() { TrackIds = [restored.Id], Index = 0, Position = 35 }, [restored]);
    var primary = WindowsAudioPlayer.Last!;
    primary.LocalDuration = 180;
    primary.IgnoreNextSeek = true;
    await player.ToggleAsync();
    Check(player.Playing && primary.StartedAt == 0 && player.CaptureResume()?.Position == 0,
        "A failed restored-position seek blocked playback or retained the stale position");
    Check(session.Observations.Any(entry => entry.Stage == "resume_failed" && entry.Position == 35),
        "Resume failure diagnostics lost the attempted position");
}
{
    var session = new MusicSession();
    var primary = new WindowsAudioPlayer { LocalDuration = 180 };
    var player = new MusicPlayer(session);
    player.AttachDecks(primary, null);
    await player.PlayAsync(tracks[0] with { Duration = 180 });
    primary.Tick(35);
    primary.SuspendWithoutFailure();
    Check(player.PlaybackInterrupted, "An unexpected native stop was mistaken for user pause");
    primary.IgnoreNextSeek = true;
    await player.SetTransportPlayingAsync(true);
    Check(player.Playing && primary.StartedAt == 0 && player.CaptureResume()?.Position == 0,
        "An unconfirmed native seek blocked playback or kept the stale checkpoint");
    var failed = session.Stages.Last(entry => entry.Stage == "play").Action;
    Check(session.Observations.Contains((failed, "resume_seek", 35)) &&
        session.Observations.Contains((failed, "resume_failed", 35)), "Resume telemetry lost the failed checkpoint");
    primary.Tick(1);
    await player.SetTransportPlayingAsync(false);
    await player.SetTransportPlayingAsync(false);
    Check(!player.PlaybackRequested && player.Position == 1, "Duplicate Pause restarted playback or lost a deliberate pause");
    await player.SetTransportPlayingAsync(true);
    Check(player.Playing && player.Position == 1, "Play from deliberate pause reloaded the source");
    primary.SuspendWithoutFailure();
    await player.SetTransportPlayingAsync(false);
    Check(!player.PlaybackRequested && !player.Playing && player.CaptureResume()?.Position == 1,
        "Explicit Pause after an interruption restarted playback or lost its checkpoint");
}
{
    var (session, player) = Setup();
    await player.PlayAsync(tracks[0]);
    var primary = WindowsAudioPlayer.Last!;
    primary.Tick(.25);
    primary.Tick(29.707);
    primary.SuspendWithoutFailure();
    Check(!player.PlaybackInterrupted && !session.Observations.Any(row => row.Stage == "unexpected_pause"),
        "A position 43 ms before the natural end was reported as an unexpected pause");
}
{
    var (session, player) = Setup();
    await player.PlayAsync(tracks[0], tracks);
    var native = WindowsAudioPlayer.Last!;
    native.Seek(20);
    Check(session.Listened.Count == 0, "Seeking counted as listening history");
    for (var i = 0; i < 29; i++) native.Tick(.5);
    Check(session.Listened.Count == 0, "Short preview counted as listening history");
    native.Tick(.5);
    Check(session.Listened.SequenceEqual(new[] { tracks[0].Id }), "Meaningful listening was not recorded");
    native.Tick(.5);
    Check(session.Listened.Count == 1, "Repeated position events duplicated listening history");
    await player.NextAsync();
    for (var i = 0; i < 30; i++) native.Tick(.5);
    Check(session.Listened.Count == 2, "Listening history did not reset for the next selection");
}

{
    var session = new MusicSession(); var primary = new WindowsAudioPlayer(); var secondary = new WindowsAudioPlayer();
    var player = new MusicPlayer(session); player.AttachDecks(primary, secondary);
    await player.PlayAsync(tracks[0], tracks); player.AddToQueue(tracks[5]); player.AddToQueue(tracks[7]);
    Check(player.Queue[1].Id == tracks[5].Id && player.Queue[2].Id == tracks[7].Id, "Manual queue did not take FIFO priority");
    var count = player.Queue.Count; player.AddToQueue(tracks[5]); Check(player.Queue.Count == count, "Repeated queue click duplicated a pending entry");
    player.AddToQueue([tracks[3], tracks[4]], playNext: false);
    Check(player.Queue.Skip(1).Take(4).Select(t => t.Id).SequenceEqual(new[] { tracks[5].Id, tracks[7].Id, tracks[3].Id, tracks[4].Id }),
        "Playlist append changed manual queue order");
    player.AddToQueue([tracks[4], tracks[6], tracks[1]], playNext: true);
    Check(player.Current?.Title == tracks[0].Title && player.Queue.Skip(1).Take(3).Select(t => t.Title)
        .SequenceEqual(new[] { tracks[4].Title, tracks[1].Title, tracks[5].Title }), "Play next did not insert the playlist ahead of the queue");
    await player.StopAsync();
}
{
    var session = new MusicSession(); var primary = new WindowsAudioPlayer(); var secondary = new WindowsAudioPlayer();
    var player = new MusicPlayer(session); player.AttachDecks(primary, secondary);
    await player.PlayAsync(tracks[0], tracks); session.Delay = true;
    player.AddToQueue(tracks[7]); primary.Tick(24);
    Check(player.Queue[1].Id == tracks[1].Id && player.Queue[2].Id == tracks[7].Id, "Unready queued song discarded the prepared fallback");
    Check(session.DownloadRequests == 0, "Preparing a queued song started a speculative full download");
    await player.StopAsync();
    Check(player.Current is null && !primary.Playing && !secondary.Playing, "Stopping a fade left a deck audible");
}
{
    var session = new MusicSession(); var primary = new WindowsAudioPlayer(); var secondary = new WindowsAudioPlayer();
    var player = new MusicPlayer(session); player.AttachDecks(primary, secondary);
    var preview = tracks[1] with { PlaybackVersion = "preview-hls" };
    await player.PlayAsync(preview, [preview, tracks[3]]);
    for (var tick = 0; tick < 24; tick++) primary.Tick(1);
    await Task.Delay(30);
    Check(!secondary.Playing && player.Current == preview, "Growing preview began a crossfade");
    // The deck knows the 10 seconds written so far; the song is 30 seconds long.
    primary.StreamDuration = primary.LocalDuration = 10;
    Check(player.Duration == 30 && player.Position > 10, "A growing preview showed the length written so far");
    primary.StreamDuration = primary.LocalDuration = 34;
    Check(player.Duration == 34, "A preview longer than announced kept the shorter length");
    await player.NextAsync();
    Check(player.Current?.Id == tracks[3].Id, "Preview prevented the next-track handoff");
    Check(session.Events.Count == 1, "Preview recorded duplicate listening events");
    await player.StopAsync();
}
{
    var session = new MusicSession(); var primary = new WindowsAudioPlayer(); var secondary = new WindowsAudioPlayer();
    var player = new MusicPlayer(session); player.AttachDecks(primary, secondary);
    var preview = tracks[3] with { PlaybackVersion = "preview-hls" };
    await player.PlayAsync(tracks[1], [tracks[1], preview]);
    for (var tick = 0; tick < 24; tick++) primary.Tick(1);
    await Task.Delay(30);
    Check(!secondary.Playing && player.Current?.Id == tracks[1].Id, "Player crossfaded into a growing preview");
    await player.NextAsync();
    Check(player.Current?.PlaybackVersion == "preview-hls", "Manual next failed to enter a preview");
    Check(session.Events.Count == 1, "Entering a preview duplicated listening history");
    await player.StopAsync();
}
Check(CrossfadeEnvelope.Duration(180) == 6 && CrossfadeEnvelope.Duration(12) == 4, "Old transition duration rules changed");
Check(CrossfadeEnvelope.Duration(180, 12) == 12 && CrossfadeEnvelope.Duration(180, 0) == 0 && CrossfadeEnvelope.Duration(30, 12) == 10 && CrossfadeEnvelope.Duration(180, 40) == 12, "Crossfade setting is not applied within 0-12 s and a third of the song");
Check(CrossfadeEnvelope.Fraction(3, 0, 6) == .5, "Old transition linear curve changed");
Check(Math.Abs(CrossfadeEnvelope.Smooth(0, 1, .015) - (1 - Math.Exp(-1))) < .000001, "Old transition 15 ms smoothing changed");
{
    var outgoing = new WindowsAudioPlayer(); var incoming = new WindowsAudioPlayer();
    outgoing.PlayFile("fixture", "Outgoing", "Artist"); incoming.PlayFile("fixture", "Incoming", "Artist", false);
    var gains = new List<double>(); var requested = true;
    using var cancellation = new CancellationTokenSource(3000);
    var ticker = Task.Run(async () => { while (!cancellation.IsCancellationRequested) { if (incoming.Playing) incoming.Tick(.01); if (outgoing.Playing) outgoing.Tick(.01); await Task.Delay(10); } });
    var fade = DeckCrossfade.RunAsync(outgoing, incoming, .2, () => requested, gain => gains.Add(gain), cancellation.Token);
    await Task.Delay(80); requested = false; outgoing.SetPlaying(false); incoming.SetPlaying(false);
    await Task.Delay(50); var pausedCount = gains.Count; var refreshes = incoming.Refreshes; await Task.Delay(60);
    Check(!fade.IsCompleted && gains.Count == pausedCount && incoming.Refreshes == refreshes, "Paused crossfade kept polling the decks");
    requested = true; outgoing.SetPlaying(true); incoming.SetPlaying(true); await fade;
    Check(gains[^1] == 1 && gains.All(g => g is >= 0 and <= 1), "Crossfade did not complete its media-time gain ramp");
    cancellation.Cancel(); await ticker; outgoing.Stop(); incoming.Stop();
}
{
    var (session, player) = Setup();
    Check(MusicPlayer.NormalizationGainDb(tracks[0] with { Lufs = -8, TruePeak = -1 }, "normal") == -6, "Loud master target incorrect");
    Check(MusicPlayer.NormalizationGainDb(tracks[0] with { Lufs = -30, TruePeak = -20 }, "normal") == 6, "Quiet gain exceeded +6 dB");
    Check(MusicPlayer.NormalizationGainDb(tracks[0] with { Lufs = -24, TruePeak = -3 }, "normal") == 2, "Quiet gain exceeded peak limit");
    var hot = tracks[0] with { Lufs = -14, TruePeak = 4 };
    Check(MusicPlayer.NormalizationGainDb(hot, "normal") == -5, "Hot peak must reach -1 dBFS even at target loudness");
    Check(MusicPlayer.NormalizationGainDb(tracks[0] with { PlaybackGainDb = -8 }, "normal") == 0, "Unknown loudness must use unity gain");
    Check(MusicPlayer.NormalizationGainDb(hot with { TruePeak = double.NaN }, "normal") == 0, "Invalid peak must use unity gain");
    Check(MusicPlayer.NormalizationGainDb(hot, "normal", enabled: false) == 0, "Disabled normalization must use unity gain");
    Check(MusicPlayer.NormalizationGainDb(tracks[0] with { Lufs = -14, TruePeak = -8 }, "quiet") == -5, "Quiet target incorrect");
    Check(MusicPlayer.NormalizationGainDb(tracks[0] with { Lufs = -14, TruePeak = -8 }, "loud") == 3, "Loud target incorrect");
    var loud = tracks[0] with { Lufs = -8, TruePeak = -1 };
    await player.PlayAsync(loud, tracks.Prepend(loud));
    Check(Math.Abs(WindowsAudioPlayer.Last!.Volume - Math.Pow(10, -.3)) < .00001, "Measured loudness attenuation missing");
    var current = player.Current;
    Check(player.ReplaceUpcoming(current!.Id, [tracks[3], tracks[5]]), "Recommendations not queued");
    Check(player.Current == current && player.Playing && player.Queue.Skip(player.QueueIndex + 1).SequenceEqual(new[] { tracks[3], tracks[5] }), "Recommendations changed current playback or retained old queue");
    Check(!player.ReplaceUpcoming("old seed", [tracks[7]]), "Stale recommendation replaced queue");
    var retained = player.Queue.ToArray();
    Check(!player.ReplaceUpcoming(current.Id, []), "Empty recommendations were accepted");
    Check(!player.ReplaceUpcoming(current.Id, [current]), "Seed-only radio was accepted");
    Check(player.Queue.SequenceEqual(retained) && player.Current == current && player.Playing,
        "Empty or seed-only recommendations changed playback or cleared the queue");
    await player.NextAsync(); Check(WindowsAudioPlayer.Last.Volume == 1, "Loudness gain leaked between songs");
    await player.PlayAsync(tracks[0] with { Lufs = -30, TruePeak = -20 });
    Check(WindowsAudioPlayer.Last.Volume == 1, "Native gain exceeded unity");
    await player.SetVolumeAsync(.5);
    Check(Math.Abs(WindowsAudioPlayer.Last.Volume - .5 * Math.Pow(10, .3)) < .00001, "Quiet song did not use available gain");
    session.PlaybackPreferences = new() { VolumeLevel = "quiet" };
    var quiet = tracks[1] with { Lufs = -14, TruePeak = -8 };
    await player.PlayAsync(quiet, [quiet, tracks[3]]);
    Check(Math.Abs(WindowsAudioPlayer.Last.Volume - .5 * Math.Pow(10, -.25)) < .00001, "Volume level ignored");
    await player.SetEvenSongVolumeAsync(false);
    Check(WindowsAudioPlayer.Last.Volume == .5, "Device toggle did not restore the current deck volume");
    await player.SetEvenSongVolumeAsync(true);
    await player.NextAsync();
    Check(WindowsAudioPlayer.Last.Volume == .5, "Measured gain leaked between songs");
    await player.SetVolumeAsync(0); Check(WindowsAudioPlayer.Last.Volume == 0, "Normalization overrode mute");
}
{
    var session = new MusicSession(); var primary = new WindowsAudioPlayer(); var secondary = new WindowsAudioPlayer();
    var player = new MusicPlayer(session); player.AttachDecks(primary, secondary);
    var a = tracks[1] with { Lufs = -5, TruePeak = 4 }; var b = tracks[3] with { Lufs = -12, TruePeak = -3 };
    player.UiActive = false;
    var notifications = new List<string?>();
    player.Changed += () => notifications.Add(player.NotificationPlayback.Track?.Id);
    await player.PlayAsync(a, [a, b]); primary.Tick(24); secondary.Tick(.1); await Task.Delay(90);
    Check(player.NotificationPlayback.Track?.Id == a.Id, "Preloading published the incoming song too early");
    secondary.Tick(3.5); await Task.Delay(90);
    var shown = player.NotificationPlayback;
    Check(player.Crossfading && shown.Track?.Id == b.Id && shown.Position == secondary.Position
        && shown.Duration == secondary.Duration && shown.Playing && notifications.Last() == b.Id,
        "Background crossfade retained the outgoing notification or mixed positions across songs");
    var left = Math.Pow(10, -9.0 / 20); var right = Math.Pow(10, -2.0 / 20);
    Check(primary.Volume < left && secondary.Volume > 0 && secondary.Volume <= right, "Crossfade ignored each song's normalization");
    Check(Math.Abs(primary.Volume / left + secondary.Volume / right - 1) < .00001, "Normalization changed linear fade envelope");
    await player.SetEvenSongVolumeAsync(false);
    Check(Math.Abs(primary.Volume + secondary.Volume - 1) < .00001, "Device toggle did not update both crossfading decks");
    await player.SetEvenSongVolumeAsync(true);
    secondary.Tick(4); await Task.Delay(90);
    Check(player.Current?.Id == b.Id && Math.Abs(secondary.Volume - right) < .00001, "Normalization lost at deck handoff");
    Check(player.NotificationPlayback.Track?.Id == b.Id && player.NotificationPlayback.CanSeek,
        "Notification reverted to the outgoing deck after the crossfade");
    await player.StopAsync();
}
{
    var session = new MusicSession();
    var primary = new WindowsAudioPlayer();
    var secondary = new WindowsAudioPlayer();
    var player = new MusicPlayer(session) { UiActive = false };
    player.AttachDecks(primary, secondary);
    await player.PlayAsync(tracks[1], [tracks[1], tracks[3]]);
    primary.Tick(24);
    secondary.Tick(.1);
    await Task.Delay(90);
    secondary.Tick(4);
    await Task.Delay(90);
    Check(player.NotificationPlayback.Track?.Id == tracks[3].Id, "Incoming notification never appeared");
    secondary.RaiseFailed();
    await Task.Delay(90);
    Check(!player.Crossfading && player.NotificationPlayback.Track?.Id == tracks[1].Id
        && player.NotificationPlayback.Position == primary.Position, "Failed mix left the wrong song on Android controls");
}
{
    var session = new MusicSession(); var primary = new WindowsAudioPlayer(); var secondary = new WindowsAudioPlayer();
    var player = new MusicPlayer(session) { AutoDj = false }; player.AttachDecks(primary, secondary);
    await player.PlayAsync(tracks[1], [tracks[1], tracks[3]]);
    await Task.Delay(20); primary.Tick(26);
    Check(!player.Crossfading && !secondary.Playing && primary.Volume == 1, "Auto DJ off still crossfades");
    primary.Tick(4); primary.RaiseEnded(); await Task.Delay(20);
    Check(player.Current?.Id == tracks[3].Id && player.Playing, "Auto DJ off stopped normal queue advancement");
}
{
    var (_, player) = Setup(); player.FollowingHost = true;
    var sequence = new[] { tracks[1] with { Lufs = -14, TruePeak = 4 }, tracks[3] with { Lufs = -8, TruePeak = -1 } };
    await player.SynchronizeHostAsync(sequence, 0, 12, true, false, false);
    Check(!player.Playing, "Guest started before receiving a fresh position after preparation");
    await player.SynchronizeHostAsync(sequence, 0, 14, true, false, false);
    Check(player.Position == 14 && player.Playing && !player.AutoDj, "Guest did not synchronize position or Auto DJ");
    Check(Math.Abs(WindowsAudioPlayer.Last!.Volume - Math.Pow(10, -.25)) < .00001, "Guest deck ignored peak protection");
    await player.SetEvenSongVolumeAsync(false);
    await player.PauseLocallyAsync();
    Check(!player.Playing && player.FollowingHost && player.Current is not null, "Local pause left or cleared the session");
    await player.SynchronizeHostAsync(sequence, 0, 15, true, false, false);
    Check(player.Playing && player.Position == 15, "Local resume did not align to host");
    await player.SynchronizeHostAsync(sequence, 0, 16, false, false, false);
    Check(player.Position == 16 && !player.Playing, "Host pause did not reach guest");
    try { await player.NextAsync(); throw new Exception("Guest controlled queue"); } catch (InvalidOperationException) { }
    try { player.AddToQueue(tracks[5]); throw new Exception("Guest edited queue"); } catch (InvalidOperationException) { }
    await player.SynchronizeHostAsync(sequence, 1, 2, true, true, false);
    await player.SynchronizeHostAsync(sequence, 1, 3, true, true, false);
    Check(player.QueueIndex == 1 && player.Position == 3 && player.AutoDj, "Host skip did not reach guest");
    Check(WindowsAudioPlayer.Last!.Volume == 1, "Guest's local toggle did not survive a host track change");
}
{
    var (_, player) = Setup(); player.FollowingHost = true;
    var sequence = new[] { tracks[1] };
    await player.SynchronizeHostAsync(sequence, 0, 1, true, false, false);
    await player.SynchronizeHostAsync(sequence, 0, 1, true, false, false);
    var audio = WindowsAudioPlayer.Last!;
    var seeks = audio.Seeks;
    await player.SynchronizeHostAsync(sequence, 0, 4, true, false, false);
    Check(audio.Seeks == seeks, "One delayed timing sample caused a hard seek");
    var hostPosition = 1.3;
    for (var i = 0; i < 100; i++)
    {
        audio.Tick(.2); hostPosition += .2;
        await player.SynchronizeHostAsync(sequence, 0, hostPosition, true, false, false);
        Check(audio.PlaybackRate is >= .985 and <= 1.015, "Drift correction exceeded the speed limit");
    }
    Check(audio.Seeks == seeks && Math.Abs(player.Position - hostPosition) < .2, "Small drift did not converge without seeking");
    await player.SynchronizeHostAsync(sequence, 0, 5, true, false, false, controlRevision: 1);
    Check(player.Position == 5 && audio.PlaybackRate == 1, "Explicit host replay did not seek immediately");
    await player.SynchronizeHostAsync(sequence, 0, 5.2, false, false, false, controlRevision: 2);
    Check(!player.Playing && player.Position == 5.2, "Pause did not align silently");
    await player.SynchronizeHostAsync(sequence, 0, 5.2, true, false, false, controlRevision: 3);
    Check(player.Playing && audio.PlaybackRate == 1, "Resume retained drift correction");
    for (var i = 0; i < 3; i++) await player.SynchronizeHostAsync(sequence, 0, 10, true, false, false, controlRevision: 3);
    Check(player.Position == 10, "Sustained large drift did not recover");
}
{
    var (_, player) = Setup();
    var savedTracks = new[] { new MusicTrack("abcdefghijk", "First", "Artist"), new MusicTrack("lmnopqrstuv", "Second", "Artist") };
    player.RestoreResume(new() { TrackIds = savedTracks.Select(t => t.Id).ToList(), Index = 1, Position = 12 }, savedTracks);
    Check(player.Current?.Id == "lmnopqrstuv" && player.QueueIndex == 1 && player.Position == 12 && !player.PlaybackRequested, "Resume lost song, queue, position or paused state");
    Check(WindowsAudioPlayer.Last!.Title is null, "Paused resume loaded audio before Play");
    player.RestoreResume(new() { TrackIds = savedTracks.Select(t => t.Id).ToList(), Index = 1, Position = 18 }, savedTracks);
    Check(player.Position == 18 && !player.PlaybackRequested, "Newer server checkpoint did not replace paused metadata");
    Check(player.CanSeek, "Paused restored track cannot be scrubbed");
    await player.SeekAsync(24);
    Check(player.Position == 24 && !player.PlaybackRequested && WindowsAudioPlayer.Last!.Title is null, "Scrubbing paused resume loaded or started audio");
    await player.ToggleAsync();
    Check(player.Playing && Math.Abs(player.Position - 24) < .01, "Play did not seek to saved position");
    var state = player.CaptureResume();
    Check(state?.Index == 1 && state.TrackIds.SequenceEqual(savedTracks.Select(t => t.Id)), "Resume capture changed queue order");
}
{
    var (session, player) = Setup(); player.AutoDj = false; player.RepeatMode = "one";
    await player.PlayAsync(tracks[0], tracks); WindowsAudioPlayer.Last!.Tick(30); WindowsAudioPlayer.Last.RaiseEnded(); await Task.Yield();
    Check(player.Current == tracks[0] && player.QueueIndex == 0 && player.Playing && player.Position == 0, "Repeat one did not restart the completed song");
    await player.NextAsync(); Check(player.Current == tracks[1], "Repeat one blocked explicit Next");
    player.RepeatMode = "all"; await player.PlayAsync(tracks[^1], tracks, tracks.Count - 1); WindowsAudioPlayer.Last!.RaiseEnded(); await Task.Yield();
    Check(player.QueueIndex == 0 && player.Playing, "Repeat all did not wrap the queue");
    player.RepeatMode = "off"; await player.PlayAsync(tracks[^1], tracks, tracks.Count - 1); WindowsAudioPlayer.Last!.RaiseEnded(); await Task.Yield();
    Check(!player.PlaybackRequested, "Repeat off did not stop at the end");
}
{
    // 15 Dec 2026: Auto DJ stopped with "The next song could not start" when a suggestion had no recording on the server.
    var (session, player) = Setup(); player.AutoDj = false;
    var radio = new List<MusicTrack> { new("seed", "Unholy", "Sam Smith"), new("deezer:1", "Gone", "A"), new("deezer:2", "Also gone", "B"), new("deezer:3", "Plays", "C") };
    session.MissingIds.UnionWith(["deezer:1", "deezer:2"]);
    await player.PlayAsync(radio[0], radio); WindowsAudioPlayer.Last!.Tick(30); WindowsAudioPlayer.Last.RaiseEnded(); await Task.Delay(20);
    Check(player.Current?.Id == "deezer:3" && player.Playing && session.Messages.Count == 0, "An unavailable suggestion stopped the queue");
    Check(player.Queue.Select(t => t.Id).SequenceEqual(["seed", "deezer:3"]), "Unavailable suggestions stayed in the queue");
    var (stuckSession, stuck) = Setup(); stuck.AutoDj = false;
    stuckSession.MissingIds.UnionWith(radio.Skip(1).Select(t => t.Id));
    await stuck.PlayAsync(radio[0], radio); WindowsAudioPlayer.Last!.Tick(30); WindowsAudioPlayer.Last.RaiseEnded(); await Task.Delay(20);
    Check(stuck.Current?.Id == "seed" && !stuck.PlaybackRequested && stuckSession.Messages.Count == 1, "A queue of unavailable songs did not stop with one message");
}
{
    // Next pressed on another device and a removed library song (410) skip the same way.
    var (session, player) = Setup(); player.AutoDj = false;
    var mixed = new List<MusicTrack> { new("seed", "Seed", "A"), new("removed", "Removed", "B"), new("deezer:9", "Plays", "C") };
    session.MissingIds.Add("removed");
    await player.PlayAsync(mixed[0], mixed);
    await player.ApplyRemoteControlAsync(new() { Action = "next" });
    Check(player.Current?.Id == "deezer:9" && player.Playing && session.Messages.Count == 0, "Remote Next stopped on a missing song");
    // What a press on another device changes here, and what this device keeps of it.
    static PlaybackControl Press(string action, string value = "null") => System.Text.Json.JsonSerializer.Deserialize<PlaybackControl>($$"""{"id":"x","action":"{{action}}","value":{{value}}}""")!;
    await player.ApplyRemoteControlAsync(Press("shuffle", "true")); await player.ApplyRemoteControlAsync(Press("shuffle", "true"));
    await player.ApplyRemoteControlAsync(Press("repeat", "\"one\"")); await player.ApplyRemoteControlAsync(Press("volume", "0.25"));
    Check(player.Shuffle && player.RepeatMode == "one" && player.Volume == (MusicPlayer.KeepsOwnVolume ? 1 : .25), "A setting from another device was not taken as it was sent");
    await player.SavePreferencesAsync();
    Check(session.Saved.Single() == (player.Volume, true, "one"), "The settings from another device were not kept");
    await player.ApplyRemoteControlAsync(Press("stop"));
    Check(!player.PlaybackRequested && player.Current?.Id == "deezer:9", "Stop from another device went on playing or lost the song");
}
{
    var session = new MusicSession(); var player = new MusicPlayer(session);
    var currentDeck = new WindowsAudioPlayer(); var nextDeck = new WindowsAudioPlayer();
    player.AttachDecks(currentDeck, nextDeck); player.RepeatMode = "one";
    await player.PlayAsync(tracks[0], tracks);
    session.FailPlayback = true; player.RepeatMode = "off";
    Check(nextDeck.Title is null, "Failed preparation unexpectedly loaded the standby deck");
    session.FailPlayback = false; currentDeck.Tick(5);
    Check(nextDeck.Title == tracks[1].Title, "Failed upcoming preparation was never retried");
}
{
    var session = new MusicSession(); var player = new MusicPlayer(session);
    var primary = new WindowsAudioPlayer(); var secondary = new WindowsAudioPlayer(); player.AttachDecks(primary, secondary);
    player.RestoreResume(new() { TrackIds = [tracks[1].Id], Index = 0, Position = 7 }, tracks);
    Check(session.LocalPlays == 0 && !player.Playing, "Restoring startup state activated playback");
    await player.ToggleAsync();
    Check(session.LocalPlays == 1 && player.Playing, "Local resume did not activate playback");
    await player.ApplyPlaybackCommandAsync(new() { Action = "pause", DeviceId = new string('b', 32), FromName = "Pixel", Playing = true, Position = 12,
        Track = new() { Id = tracks[1].Id } }, tracks, () => Task.FromResult(true));
    Check(!player.Playing && !player.PlaybackRequested && player.RemoteActive && player.RemoteDeviceName == "Pixel" && player.RemotePlaying,
        "Automatic pause did not enter remote mode");
    Check(player.Queue.Count == 1 && player.Current?.Id == tracks[1].Id && player.Position >= 12 && session.LocalPlays == 1,
        "Remote handover changed queue, lost position or echoed activation");
    var renders = 0; var seekRenders = 0;
    player.Changed += () => renders++;
    player.RemotePositionChanged += () => seekRenders++;
    player.RemoteTick();
    Check(player.CaptureResume() is null && renders == 0 && seekRenders == 1,
        "Controller tick captured a checkpoint or redrew other player controls");
    await player.ToggleAsync();
    Check(player.RemoteActive && !player.RemotePlaying && !player.Playing && session.LocalPlays == 1,
        "Pausing the remote player took playback back or echoed a local activation");
    player.ApplyRemoteState(tracks[1].Id, true, 13);
    Check(!player.RemotePlaying, "An earlier device poll replaced the pending pause");
    player.RemoteTick(); player.ApplyRemoteState(tracks[1].Id, false, 14);
    Check(session.LocalPlays == 1, "Following remote state activated local playback");
    var confirmResume = new TaskCompletionSource<bool>();
    var resumeAttempts = 0;
    player.ResumeRemoteHere = async target =>
    {
        Check(target == new string('b', 32), "Play requested a move from the wrong device");
        resumeAttempts++;
        var resume = new PlaybackHandover { Action = "play", Playing = true,
            Resume = new() { TrackIds = [tracks[1].Id], Index = 0, Position = 14 } };
        return await player.ApplyPlaybackCommandAsync(resume, tracks, () => confirmResume.Task) ? null : "Move failed";
    };
    var pendingResume = player.ToggleAsync();
    await player.ToggleAsync();
    Check(player.RemoteActive && !player.Playing && session.LocalPlays == 1 && resumeAttempts == 1,
        "Resuming locally before confirmation lost remote ownership or started a duplicate handoff");
    confirmResume.SetResult(false);
    await pendingResume;
    Check(player.RemoteActive && !player.Playing, "A failed resume dropped the remote controls");
    confirmResume = new();
    pendingResume = player.ToggleAsync();
    confirmResume.SetResult(true);
    await pendingResume;
    Check(!player.RemoteActive && player.Playing && Math.Abs(player.Position - 14) < .01 && session.LocalPlays == 1,
        "Confirmed Play did not resume locally from the remote checkpoint");
    await player.ApplyRemoteControlAsync(new() { Action = "pause" });
    await player.ApplyRemoteControlAsync(new() { Action = "play" });
    Check(player.Playing && session.LocalPlays == 1, "Remote play echoed a local activation");
    await player.PauseLocallyAsync(); secondary.SetPlaying(true);
    Check(player.PlaybackRequested && session.LocalPlays == 2, "Native transport play did not activate playback");
    var takeover = new PlaybackHandover { Id = "takeover", Action = "play", Resume = new() { TrackIds = [tracks[3].Id], Index = 0, Position = 8 }, Playing = true };
    var applied = await player.ApplyPlaybackCommandAsync(takeover, tracks, () => Task.FromResult(true));
    Check(applied && player.Current == tracks[3] && player.Playing && player.Position == 8 && primary.StartedAt == 8 && session.LocalPlays == 2,
        "Manual transfer echoed a local activation or lost its checkpoint");
    player.EnterRemote(new string('b', 32), "Pixel", 9, true);
    var paused = takeover with { Id = "paused-takeover", Playing = false };
    var ready = new TaskCompletionSource<bool>();
    secondary.HoldOpening = true;
    var staged = player.ApplyPlaybackCommandAsync(paused, tracks, () => ready.Task);
    Check(!staged.IsCompleted && player.ReportingHandoff is null && player.RemoteActive, "Opening deck was reported as loaded");
    secondary.HoldOpening = false;
    for (var i = 0; i < 100 && player.ReportingHandoff is null; i++) await Task.Delay(10);
    Check(!staged.IsCompleted && player.RemoteActive && secondary.Title == tracks[3].Title && secondary.Position == 8
        && !secondary.Playing && secondary.StartedAt is null && player.ReportingHandoff?.Deck == secondary,
        "Paused receiver must load and seek silently before confirmation");
    ready.SetResult(false);
    Check(!await staged && player.RemoteActive && player.RemoteDeviceName == "Pixel" && secondary.Title is null,
        "Failed handoff changed the output or left its staged recording loaded");
    applied = await player.ApplyPlaybackCommandAsync(paused with { Id = "confirmed" }, tracks, () => Task.FromResult(true));
    Check(applied && !player.RemoteActive && !player.Playing && player.Current == tracks[3] && player.Position == 8 && secondary.StartedAt is null,
        "Confirmed paused takeover lost the checkpoint or started playback");
    player.EnterRemote(new string('b', 32), "Pixel", 9, true);
    await player.PlayAsync(tracks[5], tracks);
    Check(!player.RemoteActive && player.Playing && session.LocalPlays == 3, "Choosing a song did not take playback back");

    // The device this one controls: its modes, its song that still loads, its list, and what stays when it goes.
    player.EnterRemote(new string('b', 32), "Pixel", 9, true);
    var there = new PlaybackDevice { Id = new string('b', 32), Name = "Pixel", Status = "buffering", Position = 0, Age = 1, Duration = 30, Shuffle = true, RepeatMode = "all",
        Track = new() { Id = tracks[3].Id, Title = tracks[3].Title } };
    player.FollowRemote(there with { Id = new string('c', 32), Position = 20 });
    Check(player.Position is >= 9 and < 10, "Another device than the controlled one moved the position");
    player.FollowRemote(there); await Task.Delay(300);
    Check(player.RemotePlaying && player.Position == 0 && player.Shuffle && player.RepeatMode == "all", "A song that still loads there shows as paused, or its position runs");
    player.FollowRemote(there with { Status = "playing" }); await Task.Delay(300);
    Check(player.RemotePlaying && player.Position > 1.2, "The position there stands still while it plays");
    session.Library.AddRange(tracks);
    player.MirrorQueue(new() { TrackIds = [tracks[1].Id, tracks[3].Id, tracks[7].Id], Index = 1, Queued = [2] });
    Check(player.Queue.Select(t => t.Id).SequenceEqual([tracks[1].Id, tracks[3].Id, tracks[7].Id]) && player.Current?.Id == tracks[3].Id && player.QueueIndex == 1
        && player.QueuedSongs?.Single().Id == tracks[7].Id, "The list of the controlled device was not taken over");
    player.FollowRemote(there with { Status = "paused", Position = 17 });
    player.LeaveRemote();
    Check(!player.RemoteActive && !player.Playing && player.Current?.Id == tracks[3].Id && player.Position == 17, "This device lost the place when the other one went");
    await player.PlayAsync(tracks[5], tracks);
    var activations = session.LocalPlays;
    secondary.RaiseEnded(); await Task.Yield();
    Check(session.LocalPlays == activations, "Automatic queue advancement activated playback");
}
{
    var sourceSession = new MusicSession(); var targetSession = new MusicSession { DeviceId = new string('b', 32) };
    var source = new MusicPlayer(sourceSession) { AutoDj = false };
    var target = new MusicPlayer(targetSession) { AutoDj = false };
    var sourcePrimary = new WindowsAudioPlayer(); var sourceSecondary = new WindowsAudioPlayer();
    var targetPrimary = new WindowsAudioPlayer(); var targetSecondary = new WindowsAudioPlayer();
    source.AttachDecks(sourcePrimary, sourceSecondary); target.AttachDecks(targetPrimary, targetSecondary);
    MusicTrack[] list = [new("abcdefghijk", "Previous", "Artist"), new("lmnopqrstuv", "Current", "Artist"),
        new("wxyzABCDEFG", "Next", "Artist"), new("HIJKLMNOPQR", "Last", "Artist")];
    source.RepeatMode = "all"; target.RepeatMode = "one";
    await source.PlayAsync(list[1], list, 1);
    source.QueueIdentity.Radio = true;
    sourcePrimary.Tick(12);
    // Shuffle puts the queue itself in a random order with the current song first, so the steps below use the list's order and only carry the mode.
    var resume = source.CaptureResume()! with { Shuffle = true };
    var ids = resume.TrackIds;
    var first = new PlaybackHandover { Id = "forward", Action = "play", Resume = resume, Playing = true };
    var ready = new TaskCompletionSource<bool>();
    var started = target.ApplyPlaybackCommandAsync(first, [list[1]], () => ready.Task);
    Check(target.ReportingHandoff?.Queue.Select(track => track.Id).SequenceEqual(ids) == true && source.Playing && !target.Playing,
        "Receiver dropped queue entries missing from its library while staging playback");
    ready.SetResult(true);
    Check(await started, "Receiver could not load the handoff");
    Check(target.Playing && target.Position == 12 && target.QueueIndex == 1 && target.Queue.Select(track => track.Id).Order().SequenceEqual(ids.Order())
        && target.Shuffle && target.RepeatMode == "all" && target.Autoplay && target.QueueIdentity.Radio,
        "Receiver lost the queue, index, playhead or playback modes");
    target.ToggleShuffle(); // The steps below follow the list's own order.
    Check(target.Queue.Select(track => track.Id).SequenceEqual(ids), "Turning shuffle off did not bring back the moved list's order");
    await source.ApplyPlaybackCommandAsync(new() { Action = "pause", DeviceId = targetSession.DeviceId, Playing = true }, list, () => Task.FromResult(true));
    source.UiActive = target.UiActive = false;
    (targetPrimary.Playing ? targetPrimary : targetSecondary).RaiseEnded(); await Task.Yield();
    Check(target.Playing && target.Current?.Id == ids[2] && target.QueueIndex == 2 && targetSession.LocalPlays == 0
        && target.Current.Url == "https://www.youtube.com/watch?v=" + ids[2],
        "The receiving deck did not advance locally while the sender was idle");
    Check(source.RemoteActive && !source.Playing && source.Queue.Select(track => track.Id).SequenceEqual(ids),
        "The sender lost its queue while following the receiver");
    (targetPrimary.Playing ? targetPrimary : targetSecondary).Tick(5);
    var second = first with { Id = "return", Resume = target.CaptureResume() };
    Check(await source.ApplyPlaybackCommandAsync(second, list, () => Task.FromResult(true)), "Original device could not take playback back");
    await target.ApplyPlaybackCommandAsync(new() { Action = "pause", DeviceId = sourceSession.DeviceId, Playing = true }, list, () => Task.FromResult(true));
    Check(source.Playing && source.Position == 5 && source.QueueIndex == 2 && source.Queue.Select(track => track.Id).SequenceEqual(ids),
        "Returning playback lost the receiver's song, position or queue");
    (sourcePrimary.Playing ? sourcePrimary : sourceSecondary).RaiseEnded(); await Task.Yield();
    Check(source.Playing && source.Current?.Id == ids[3], "Original device did not advance after taking playback back");
    (sourcePrimary.Playing ? sourcePrimary : sourceSecondary).RaiseEnded(); await Task.Yield();
    Check(source.Playing && source.Current?.Id == ids[0], "Repeat all was lost after taking playback back");

    ready = new();
    var third = first with { Id = "near-end", Resume = source.CaptureResume()! with { Position = 29 } };
    started = target.ApplyPlaybackCommandAsync(third, list, () => ready.Task);
    Check(target.ReportingHandoff is not null, "Receiver did not stage the recording returning at its end");
    ((WindowsAudioPlayer)target.ReportingHandoff!.Deck).RaiseEnded();
    ready.SetResult(true);
    Check(await started && target.Playing && target.Current?.Id == ids[1] && target.QueueIndex == 1,
        "Receiver lost the end of the song while waiting for confirmation");

    var stopped = first with { Id = "autoplay-off", Resume = third.Resume! with { Autoplay = false } };
    Check(await target.ApplyPlaybackCommandAsync(stopped, list, () => Task.FromResult(true)), "Receiver could not load the autoplay-off handoff");
    (targetPrimary.Playing ? targetPrimary : targetSecondary).RaiseEnded(); await Task.Yield();
    Check(!target.Playing && !target.Autoplay && target.Current?.Id == ids[0] && target.Queue.Count == ids.Count,
        "Receiver ignored autoplay off or discarded the queue at the end");

    var missingUpload = first with { Id = "missing-upload", Resume = resume with { TrackIds = [ids[0], ids[1], "local-0123456789abcdef"] } };
    Check(!await target.ApplyPlaybackCommandAsync(missingUpload, list, () => throw new Exception("Receiver confirmed without its next local upload")),
        "Receiver accepted a handoff that would lose a local upload");
    Check(!target.Playing && target.Current?.Id == ids[0] && target.Queue.Select(track => track.Id).SequenceEqual(ids),
        "Failed local upload handoff changed existing playback");
}
{
    // Queueing after "Play here", and from the device that only controls the music.
    MusicTrack[] songs = Enumerable.Range(0, 40).Select(i => new MusicTrack("song" + i.ToString("D7"), "Song " + i, "Artist")).ToArray();
    static MusicPlayer Fresh(MusicSession? session = null)
    {
        var fresh = new MusicPlayer(session ?? new()) { AutoDj = false }; fresh.AttachDecks(new WindowsAudioPlayer(), new WindowsAudioPlayer()); return fresh;
    }
    PlaybackHandover Move(PlaybackResume resume) => new() { Id = Guid.NewGuid().ToString("N"), Action = "play", Playing = true, Resume = resume };
    PlaybackResume List(int count, int at = 0, bool shuffle = false) => new() { TrackIds = songs.Take(count).Select(t => t.Id).ToList(), Index = at, Position = 2, Shuffle = shuffle };
    static string Titles(MusicPlayer player) => string.Join(",", player.Queue.Select(t => t.Title.Replace("Song ", "")));

    var moved = Fresh();
    Check(await moved.ApplyPlaybackCommandAsync(Move(List(40, shuffle: true)), songs, () => Task.FromResult(true)) && moved.Shuffle, "Shuffled queue could not move");
    var mixed = Fresh(); mixed.ToggleShuffle(); await mixed.PlayAsync(songs[1], songs.Take(8).ToArray(), 1);
    var there = Fresh();
    Check(await there.ApplyPlaybackCommandAsync(Move(mixed.CaptureResume()!), songs, () => Task.FromResult(true)) && there.Shuffle && there.Current?.Id == songs[1].Id, "A shuffled queue could not move");
    var rest = new HashSet<string> { there.Current!.Id };
    for (var i = 0; i < 7; i++) { await there.NextAsync(); rest.Add(there.Current!.Id); }
    Check(rest.SetEquals(songs.Take(8).Select(t => t.Id)), "A moved shuffled queue skipped or repeated a song");
    var played = new List<string>();
    for (var i = 0; i < 15; i++) { await moved.NextAsync(); played.Add(moved.Current!.Id); }
    Check(!played.SequenceEqual(songs.Skip(1).Take(15).Select(t => t.Id)) && played.Distinct().Count() == 15, "Shuffle played in list order after a takeover");

    var source = Fresh();
    await source.PlayAsync(songs[0], songs.Take(5).ToArray(), 0);
    source.AddToQueue(songs[20]); source.AddToQueue(songs[3]);
    var resume = source.CaptureResume()!;
    Check(resume.Queued is [1, 2] && resume.Songs?.Any(t => t.Id == songs[20].Id && t.Title == "Song 20") == true, "Queued songs or names were left out of the handoff");
    var target = Fresh();
    await target.ApplyPlaybackCommandAsync(Move(resume), [songs[0]], () => Task.FromResult(true));
    Check(Titles(target) == Titles(source) && target.Queue.All(t => t.Channel == "Artist"), "Songs the receiver does not know lost their names");
    source.AddToQueue(songs[22]); target.AddToQueue(songs[22]);
    Check(Titles(target) == "0,20,3,22,1,2,3,4" && Titles(target) == Titles(source), "A song queued after a takeover jumped ahead: " + Titles(target));
    target.ToggleShuffle(); target.ToggleShuffle();
    Check(Titles(target) == "0,20,3,22,1,2,3,4", "Turning shuffle off lost or repeated queued songs: " + Titles(target));
    target.ToggleShuffle();
    var next = new List<string>();
    for (var i = 0; i < 3; i++) { await target.NextAsync(); next.Add(target.Current!.Title); }
    Check(next.SequenceEqual(["Song 20", "Song 3", "Song 22"]), "Shuffle passed over songs queued before the takeover: " + string.Join(",", next));

    var ended = new MusicPlayer(new()) { AutoDj = false }; var deck = new WindowsAudioPlayer(); ended.AttachDecks(deck, new WindowsAudioPlayer());
    await ended.PlayAsync(songs[30], [songs[30]]); deck.RaiseEnded(); await Task.Yield();
    var revision = ended.UserPlaybackRevision;
    await ended.ApplyPlaybackCommandAsync(Move(List(4, 1)), songs, () => Task.FromResult(true));
    Check(ended.UserPlaybackRevision != revision, "Songs prepared for the receiver's earlier list could join the moved queue");
    ended.AddToQueue(songs[9], manual: false); await ended.ContinueQueueAsync(ended.UserPlaybackRevision);
    Check(ended.Current?.Id == songs[1].Id, "A top-up skipped the song that had just moved here");

    var partly = Fresh(); partly.RestoreResume(new() { TrackIds = songs.Take(3).Select(t => t.Id).ToList(), Index = 0, Position = 1 }, [songs[0]]);
    Check(partly.PartialRestore, "The partly restored queue was not set up");
    await partly.ApplyPlaybackCommandAsync(Move(List(10, 5)), songs, () => Task.FromResult(true));
    Check(!partly.PartialRestore, "The place stopped being saved after a takeover");

    var session = new MusicSession(); var controller = Fresh(session);
    Check(await controller.QueueSongsAsync([songs[7]]) is null && session.Api.Queued.Count == 0, "A song queued here was sent to another device");
    await controller.PlayAsync(songs[0], songs.Take(3).ToArray(), 0); controller.EnterRemote(new string('b', 32), "Pixel", 1, true);
    Check(await controller.QueueSongsAsync([songs[15]]) == "Pixel" && session.Api.Queued is [{ PlayNext: false } sent] && sent.TrackIds[0] == songs[15].Id
        && Titles(controller) == "0,15,1,2", "A song queued while another device plays did not reach it");
    session.Api.FailQueue = true;
    try { await controller.QueueSongsAsync([songs[16]]); Check(false, "A failed queue request reported success"); } catch (HttpRequestException) { }
    Check(Titles(controller) == "0,15,1,2", "A song the other device never got shows in the queue here");
    session.Api.FailQueue = false;
    await controller.QueueSongsAsync(Enumerable.Range(0, 1001).Select(i => songs[i % 40]).ToList(), playNext: true);
    Check(session.Api.Queued.Count == 3 && session.Api.Queued[1].TrackIds.Count == 1 && session.Api.Queued[2].TrackIds.Count == 1000, "A long play-next list was sent out of order");

    var playing = Fresh(); await playing.PlayAsync(songs[0], songs.Take(3).ToArray(), 0); playing.AddToQueue(songs[10]);
    await playing.ApplyRemoteControlAsync(new() { Action = "queue", TrackIds = ["unknownSong", "local-0123456789abcdef", "deezer:5"],
        Songs = [new() { Id = "unknownSong", Title = "Named", Channel = "Band" }, new() { Id = "deezer:5", Title = "Suggested", Channel = "Band" }] });
    Check(Titles(playing) == "0,10,Named,Suggested,1,2" && playing.Queue[2].Channel == "Band", "The playing device did not add the queued songs: " + Titles(playing));

    MusicTrack[] wide = Enumerable.Range(0, 1000).Select(i => new MusicTrack("x" + i, new string('\u0436', 400), "\u0436")).ToArray();
    Check(System.Text.Json.JsonSerializer.Serialize(QueueSongs.Names(wide)).Length < 17_000, "Song names can push a check-in over the server's limit");
}
{
    var session = new MusicSession { Delay = true }; var player = new MusicPlayer(session); player.Attach(new(), new());
    var takeover = player.ApplyPlaybackCommandAsync(new() { Id = "superseded-takeover", Action = "play", Playing = true,
        Resume = new() { TrackIds = [tracks[1].Id], Index = 0, Position = 8 } }, tracks, () => Task.FromResult(true));
    Check(!takeover.IsCompleted, "Takeover reported success before playback was prepared");
    await player.StopAsync();
    session.Complete(0);
    Check(!await takeover, "Superseded takeover reported success");
}
{
    var (session, player) = Setup(); session.Delay = true;
    var loading = player.PlayAsync(tracks[1], tracks);
    await player.ApplyPlaybackCommandAsync(new() { Action = "pause", DeviceId = new string('b', 32), FromName = "Pixel", Playing = true }, tracks, () => Task.FromResult(true));
    session.Complete(0); await loading;
    Check(player.RemoteActive && !player.Playing && !player.PlaybackRequested && !player.Preparing && session.LocalPlays == 1,
        "Preparation restarted local playback after an automatic pause");
}
{
    var session = new MusicSession(); var primary = new WindowsAudioPlayer(); var secondary = new WindowsAudioPlayer();
    var player = new MusicPlayer(session); player.AttachDecks(primary, secondary);
    await player.PlayAsync(tracks[1], [tracks[1], tracks[3]]); primary.Tick(26); await Task.Delay(60);
    Check(player.Crossfading && secondary.Playing, "Fixture did not start its crossfade");
    await player.ApplyPlaybackCommandAsync(new() { Action = "pause", DeviceId = new string('b', 32), FromName = "Pixel", Playing = true }, tracks, () => Task.FromResult(true));
    Check(!primary.Playing && !secondary.Playing && !player.Crossfading && player.RemoteActive,
        "Automatic pause left a crossfade deck playing");
}
{
    var (session, player) = Setup(); player.FollowingHost = true;
    await player.SynchronizeHostAsync([tracks[1]], 0, 2, true, false, false);
    await player.SynchronizeHostAsync([tracks[1]], 0, 3, true, false, false);
    await player.ApplyPlaybackCommandAsync(new() { Action = "pause", DeviceId = new string('b', 32), FromName = "Pixel" }, tracks, () => Task.FromResult(true));
    await player.ApplyRemoteControlAsync(new() { Action = "pause" });
    Check(player.Playing && !player.RemoteActive && session.LocalPlays == 0, "Profile arbitration interrupted a Listen Together follower");
}
{
    var (session, player) = Setup(); player.AutoDj = false;
    await player.PlayAsync(tracks[0], tracks, source: "search");
    var native = WindowsAudioPlayer.Last!;
    for (var i = 0; i < 8; i++) native.Tick(.5);
    await player.NextAsync();
    Check(session.Events.Count == 1 && session.Events[0] == (tracks[0].Id, "skipped", 4, "search"), "Next event seconds, outcome or source incorrect");
    for (var i = 0; i < 60; i++) native.Tick(.5);
    native.RaiseEnded(); await Task.Yield();
    Check(session.Events.Count == 2 && session.Events[1].Outcome == "completed" && session.Events[1].Source == "auto_dj", "Natural end did not finalize exactly one completed event");
    for (var i = 0; i < 6; i++) native.Tick(.5);
    await player.StopAsync(); await player.StopAsync();
    Check(session.Events.Count == 3 && session.Events[2].Outcome == "stopped" && session.Events[2].Seconds == 3, "Stop lost or duplicated an event");
    await player.PlayAsync(tracks[0], tracks); player.FollowingHost = true;
    var before = session.Events.Count;
    for (var i = 0; i < 40; i++) native.Tick(.5);
    await player.StopAsync();
    Check(session.Events.Count == before && session.Listened.Count == 1, "Following a host recorded local history");
}
Console.WriteLine("PASS: shuffle, volume, playback races, history, Auto DJ, host controls, device handover and filtered drift correction.");

public static class MainThread
{
    public static bool IsMainThread => true;
    public static Task InvokeOnMainThreadAsync(Action action) { action(); return Task.CompletedTask; }
    public static Task InvokeOnMainThreadAsync(Func<Task> action) => action();
    public static Task<T> InvokeOnMainThreadAsync<T>(Func<Task<T>> action) => action();
    public static void BeginInvokeOnMainThread(Action action) => action();
}
namespace CommunityToolkit.Maui.Views { public sealed class MediaElement { } }
namespace FamilyHub.Client.Core
{
    public sealed record MusicTrack(string Id = "", string Title = "", string Channel = "") { public string Url { get; init; } = ""; public double? PlaybackGainDb { get; init; } public double? Lufs { get; init; } public double? TruePeak { get; init; } public string PlaybackVersion { get; init; } = ""; public double Duration { get; init; } = 30; public string? LibraryAlbum { get; init; } public bool Saved { get; init; } public long DownloadSize { get; init; } = 1024; public bool IsDeezerSuggestion => Id.StartsWith("deezer:", StringComparison.Ordinal); }
    public sealed record ListenerPreferences { public string VolumeLevel { get; init; } = "normal"; public bool ListeningHistoryPaused { get; init; } public double Volume { get; init; } = 1; public bool Shuffle { get; init; } }
    public sealed record PlaybackResume
    {
        public List<string> TrackIds { get; init; } = []; public int Index { get; init; } public double Position { get; init; }
        public bool? Shuffle { get; init; }
        public string? RepeatMode { get; init; }
        public bool? Autoplay { get; init; }
        public bool Radio { get; init; }
        public List<int>? Queued { get; init; }
        public List<PlaybackDeviceTrack>? Songs { get; init; }
        public bool IsValid => TrackIds.Count > 0 && Index >= 0 && Index < TrackIds.Count && double.IsFinite(Position);
    }
    public sealed class FamilyHubApiException(int statusCode) : Exception
    {
        public int StatusCode { get; } = statusCode;
        public TimeSpan? RetryAfter { get; init; }
    }
}
namespace FamilyHub.App.Services
{
    public sealed class MusicSession
    {
        public ListenerPreferences PlaybackPreferences { get; set; } = new();
        public bool EvenSongVolume { get; private set; } = true;
        public void SetEvenSongVolume(bool enabled) => EvenSongVolume = enabled;
        public MusicTrack CurrentRecording(MusicTrack track) => track;
        public MusicTrack PlaybackRecording(MusicTrack track, string path) => track;
        public List<string> Listened { get; } = [];
        public void RecordListen(MusicTrack track) => Listened.Add(track.Id);
        public string HistoryOwner => "test";
        public string ArtworkScope => "test";
        public Dictionary<string, TaskCompletionSource<string?>> Artwork { get; } = [];
        public Task<string?> GetArtworkAsync(MusicTrack track, CancellationToken token) =>
            (Artwork.TryGetValue(track.Id, out var picture) ? picture : Artwork[track.Id] = new()).Task;
        public List<(string Id, string Outcome, double Seconds, string Source)> Events { get; } = [];
        public void QueueListeningEvent(MusicTrack track, DateTimeOffset started, double seconds, double duration, double position, string outcome, string source, string owner)
        { if (seconds > 0) Events.Add((track.Id, outcome, seconds, source)); }
        public bool Connected => true;
        public Task RefreshLibraryAutomaticallyAsync(bool delayFirstRetry = false) => Task.CompletedTask;
        public int LocalPlays { get; private set; }
        public void MarkLocalPlayback() => LocalPlays++;
        public void InvalidateListeningBaseline() { }
        public bool FailPlayback { get; set; }
        public bool Delay { get; set; }
        public List<string> Messages { get; } = [];
        private readonly List<TaskCompletionSource<string>> requests = [];
        public int DownloadRequests => requests.Count;
        public bool Stream { get; set; }
        public bool CanWarmPlayback { get; set; }
        public bool HomeConnection { get; set; }
        public bool DataSaver { get; set; }
        public bool CanCacheUpcoming => HomeConnection && !DataSaver;
        public long CacheFreeBytes { get; set; } = long.MaxValue;
        public bool DelayUpcoming { get; set; }
        public int StreamRequests { get; private set; }
        public Queue<FamilyHubApiException> StreamErrors { get; } = new();
        public int RecordingRefreshes { get; private set; }
        public int PrefetchRequests { get; private set; }
        public List<(MusicTrack Track, CancellationToken Token)> UpcomingDownloads { get; } = [];
        public List<(string Action, string Stage)> Stages { get; } = [];
        public List<(string Action, string Stage, double Position)> Observations { get; } = [];
        public Dictionary<(string Action, string Stage), long> StageTimes { get; } = [];
        public Dictionary<(string Action, string Stage), string?> StageReasons { get; } = [];
        public void RememberPlaybackAttempt(string action, MusicTrack track, DateTimeOffset requestedAt) { }
        public void RecordPlaybackObservation(string action, string stage, double position, string? reason) =>
            Observations.Add((action, stage, position));
        public void ReportPlaybackStage(string action, string stage, long elapsed, string? reason)
        {
            Stages.Add((action, stage));
            StageTimes[(action, stage)] = elapsed;
            StageReasons[(action, stage)] = reason;
        }
        public HashSet<string> MissingIds { get; } = [];
        public Task<string?> GetKeptPlaybackPathAsync(MusicTrack track, CancellationToken token, bool background = false) =>
            MissingIds.Contains(track.Id) ? Task.FromException<string?>(new FamilyHubApiException(track.IsDeezerSuggestion ? 404 : 410)) : Task.FromResult(Delay || Stream ? null : FailPlayback ? "fail" : "fixture");
        public int CacheReads { get; private set; }
        public Dictionary<string, string> CachedPaths { get; } = [];
        public Task<string?> GetCachedPlaybackPathAsync(MusicTrack track, CancellationToken token, bool background = false)
        {
            CacheReads++;
            return Task.FromResult(CachedPaths.TryGetValue(track.Id, out var cached) ? cached : null);
        }
        public Task<MusicTrack> EnsureServerRecordingAsync(MusicTrack track, CancellationToken token, bool allowPreview = false,
            bool background = false, bool prefetch = false, string? action = null, bool fallback = false)
        {
            if (fallback) RecordingRefreshes++;
            if (!prefetch) return Task.FromResult(track);
            if (!background || allowPreview) throw new Exception("Next-song acquisition must request a saved copy at low priority");
            PrefetchRequests++;
            return Task.FromResult(track with { Saved = true });
        }
        public bool CanStream => Stream;
        public static bool IsStream(string source) => source.StartsWith("https://", StringComparison.Ordinal);
        public Task<string> StreamPlaybackAsync(MusicTrack track, double lead, CancellationToken token, bool background = false, string? action = null)
        {
            StreamRequests++;
            if (StreamErrors.TryDequeue(out var error)) return Task.FromException<string>(error);
            return Task.FromResult("https://music.test/stream");
        }
        public Task<string> CachePlaybackAsync(MusicTrack track, CancellationToken token, double lead = 0, bool background = false, bool upcoming = false)
        {
            if (upcoming)
            {
                if (!background || !track.Saved) throw new Exception("Next-song downloads must be saved audio at low priority");
                UpcomingDownloads.Add((track, token));
                if (track.DownloadSize > CacheFreeBytes) throw new IOException("Fixture cache is full");
                if (DelayUpcoming) return new TaskCompletionSource<string>().Task.WaitAsync(token);
                return Task.FromResult("upcoming-cache");
            }
            if (Stream) return Task.FromResult("fixture");
            var request = new TaskCompletionSource<string>(); requests.Add(request); return request.Task;
        }
        public void Complete(int i) => requests[i].SetResult("fixture");
        public void Fail(int i, Exception? error = null) => requests[i].SetException(error ?? new IOException("Old request failed"));
        public void TimeOut(int i) => requests[i].SetCanceled();
        public void SetMessage(string value, string level = "info", bool playback = false) => Messages.Add(value);
        public void PinPlayback(string? id) { }
        public void PinPreparingPlayback(string? id) { }
        public void PinUpcomingPlayback(string? id) { }
        public void PinPreparingNextPlayback(string? id) { }
        // Connect to a device: the player tests run without a server.
        public string DeviceId { get; init; } = "0123456789abcdef0123456789abcdef";
        public List<MusicTrack> Library { get; init; } = [];
        public List<MusicTrack> Downloads { get; init; } = [];
        public List<(double Volume, bool Shuffle, string? Repeat)> Saved { get; } = [];
        public Task SavePreferencesAsync(double volume, bool shuffle, string? repeatMode = null) { Saved.Add((volume, shuffle, repeatMode)); return Task.CompletedTask; }
        public Task ControlPlaybackAsync(string deviceId, string action, double? position = null, object? value = null) => Api.ControlPlaybackAsync(DeviceId, deviceId, action, position);
        public RemoteApi Api { get; } = new();
        public sealed class RemoteApi { public Task ControlPlaybackAsync(string from, string to, string action, double? position = null) => Task.CompletedTask;
            public List<PlaybackControl> Queued { get; } = [];
            public bool FailQueue { get; set; }
            public Task QueueOnDeviceAsync(string from, string to, IReadOnlyList<string> ids, IReadOnlyList<PlaybackDeviceTrack>? songs, bool playNext, CancellationToken cancellationToken = default)
            {
                if (FailQueue) throw new HttpRequestException("offline");
                Queued.Add(new() { Action = "queue", TrackIds = [.. ids], Songs = [.. songs ?? []], PlayNext = playNext }); return Task.CompletedTask;
            }
        }
    }
    public sealed class WindowsAudioPlayer : IAudioDeck
    {
        public static WindowsAudioPlayer? Last;
        public static Action<string>? SourceChanged;
        public WindowsAudioPlayer() => Last = this;
        public event Action? Changed;
        public event Action? Ended;
        public event Action<string>? Failed;
        private bool suspended;
        public bool Playing => PlaybackRequested && !suspended;
        public bool HoldOpening { get; set; }
        public bool Opening => HoldOpening;
        public bool PlaybackRequested { get; private set; }
        public string? Title { get; private set; }
        public string? Path { get; private set; }
        public double Position { get; private set; }
        public double? StartedAt { get; private set; }
        public double LocalDuration { get; set; } = 30;
        public double StreamDuration { get; set; } = 30;
        public double Duration => Title is null ? 0 : Path?.StartsWith("https://") == true ? StreamDuration : LocalDuration;
        public double Volume { get; set; }
        public bool SupportsPlaybackRate => true;
        public double PlaybackRate { get; set; } = 1;
        public int Seeks { get; private set; }
        public bool TransportEnabled { private get; set; }
        public bool IgnoreNextSeek { get; set; }
        public TaskCompletionSource? PendingSeek { get; set; }
        public Task SeekAsync(double seconds)
        {
            if (IgnoreNextSeek) IgnoreNextSeek = false;
            else Seek(seconds);
            return PendingSeek?.Task ?? Task.CompletedTask;
        }
        public int Refreshes { get; private set; }
        public void RefreshPosition() => Refreshes++;
        public void PlayFile(string path, string title, string artist, bool play = true, bool background = false)
        {
            if (path == "fail") throw new IOException();
            Position = 0; StartedAt = null; Title = title; Path = path; SourceChanged?.Invoke(title); SetPlaying(play);
        }
        public void SetPlaying(bool play)
        {
            if (play) StartedAt ??= Position;
            suspended = false;
            PlaybackRequested = play; Changed?.Invoke();
        }
        public void RaiseEnded() => Ended?.Invoke();
        public void RaiseFailed(bool resetPosition = false)
        {
            if (resetPosition) { Position = 0; Changed?.Invoke(); }
            PlaybackRequested = false;
            Failed?.Invoke("Fixture stream failed");
        }
        public void Seek(double seconds) { Position = seconds; Seeks++; Changed?.Invoke(); }
        public void Tick(double seconds) { Position += seconds * PlaybackRate; Changed?.Invoke(); }
        public void SuspendWithoutFailure()
        {
            Position = 0; Changed?.Invoke();
            suspended = true; Changed?.Invoke();
        }
        public void Stop() { var last = Title; Title = null; Path = null; PlaybackRequested = false; if (last is not null) SourceChanged?.Invoke(last); Changed?.Invoke(); }
    }
}
