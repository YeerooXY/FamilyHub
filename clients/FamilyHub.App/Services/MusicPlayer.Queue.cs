using CommunityToolkit.Maui.Views;
using FamilyHub.Client.Core;
using System.Diagnostics;

namespace FamilyHub.App.Services;

public sealed partial class MusicPlayer
{
    private readonly List<MusicTrack> queue = [];

    // The chosen list's own order; shuffle only reorders the queue, so turning it off restores this.
    private List<MusicTrack> order = [];

    private int index = -1, blendTarget = -1;

    public long UserPlaybackRevision { get; private set; }

    public long ControlRevision { get; private set; }

    public long SeekRevision { get; private set; }

    public IReadOnlyList<MusicTrack> Queue => queue;

    /// <summary>The list that is playing: replaced when another list takes its place, kept while songs are added, skipped
    /// or chosen from it. Song IDs cannot tell lists apart, because an online suggestion gets its recording's ID when it plays.</summary>
    public PlayingList QueueIdentity { get; private set; } = new();

    public sealed class PlayingList
    {
        /// <summary>The list never ends. The mark is saved with the queue, so a restart or another device keeps it going.</summary>
        public bool Radio { get; set; }

        /// <summary>Similar songs follow the list's last one. Off while more of its own songs are on their way, and for a
        /// recording that someone only checks.</summary>
        public bool GoesOn { get; set; } = true;

        /// <summary>The list has ended: the songs added from now on are similar ones. They play after all of its own songs,
        /// even with shuffle on, and leave again when the list itself goes on.</summary>
        public bool Extended { get; set; }

        internal HashSet<MusicTrack> Similar { get; } = new(ReferenceEqualityComparer.Instance);
    }

    /// <summary>The song was added after the end of the chosen list.</summary>
    public bool IsSimilar(MusicTrack track) => QueueIdentity.Similar.Contains(track);

    private MusicTrack[]? queueSnapshot;

    /// <summary>The songs the listener queued, by reference: they play before the rest of the list.</summary>
    public IReadOnlySet<MusicTrack> QueuedSongs => manualQueue;

    public int QueueIndex => index;

    public bool Shuffle { get; private set; }

    public bool Autoplay { get; private set; } = true;

    private void RequirePlaybackControl()
    {
        if (FollowingHost) throw new InvalidOperationException("The host controls playback. Leave Listen Together to choose your own music.");
    }

    public bool ReplaceUpcoming(string seedId, IEnumerable<MusicTrack> tracks, string source = "auto_dj", PlayingList? list = null)
    {
        RequirePlaybackControl();
        if (Current?.Id != seedId) return false;
        var candidates = tracks.Where(t => t.Id != seedId).DistinctBy(t => t.Id).ToList();
        if (candidates.Count == 0) return false;
        upcomingReplacementRevision++; QueueIdentity = list ?? new();
        var keep = blending ? blendTarget + 1 : index + 1;
        if (!blending) CancelUpcoming();
        queueSnapshot = null; queue.RemoveRange(keep, queue.Count - keep);
        manualQueue.Clear(); queueSource = source;
        var audibleNext = blending ? preparedTrack?.Id : null;
        queue.AddRange(candidates.Where(t => t.Id != audibleNext));
        order = queue.ToList();
        Changed?.Invoke(); if (Playing && !blending) WarmNext();
        return true;
    }

    public void ToggleShuffle()
    {
        RequirePlaybackControl();
        Shuffle = !Shuffle;
        DropSimilar();
        if (Shuffle && index >= 0 && index < queue.Count)
        {
            var shuffled = QueueSongs.ShuffledPass(queue, index, manualQueue, Random.Shared, blending);
            queueSnapshot = null; queue.Clear(); queue.AddRange(shuffled); index = 0;
            if (blending) blendTarget = 1;
        }
        if (!Shuffle && !blending) RestoreOrder();
        if (!blending) CancelUpcoming();
        Changed?.Invoke(); if (Playing) WarmNext();
    }

    public Task NextAsync() { if (RemoteActive) return SendRemoteAsync("next"); RequirePlaybackControl(); return MainThread.InvokeOnMainThreadAsync(() => NextCoreAsync(background: false)); }

    private Task NextCoreAsync(bool background, bool directStream = false)
    {
        if (!background) UserPlaybackRevision++;
        var next = blending ? blendTarget + 1 : index + 1;
        if (next >= queue.Count)
        {
            if (RepeatMode == "off" || FollowingHost || queue.Count == 0)
            {
                // Similar songs may still be on their way: the first one starts as soon as it is here.
                if (PlaybackRequested && !FollowingHost) nextWanted = UserPlaybackRevision;
                return Task.CompletedTask;
            }
            next = 0;
        }
        if (Current?.PlaybackVersion is not ("preview-hls" or "preview-source") && preparedTrack?.PlaybackVersion is not ("preview-hls" or "preview-source")
            && AutoDj && !blending && IncomingReady && Playing && Duration - Position > .15) return BlendAsync();
        var sequence = queue;
        if (Shuffle && !FollowingHost && !manualQueue.Contains(queue[next]) && !nextChosen && !ReferenceEquals(preparedTrack, queue[next]))
        {
            var chosen = Random.Shared.Next(next, ShuffleEnd(next));
            if (chosen != next)
            {
                sequence = queue.ToList();
                (sequence[next], sequence[chosen]) = (sequence[chosen], sequence[next]);
            }
        }
        var nextTrack = sequence[next];
        var warmupUnavailable = ReferenceEquals(nextTrack, failedNext)
            || !IncomingReady && next == index + 1 && (warming || ReferenceEquals(nextTrack, preparedTrack)
                || !UiActive && standby is not null && session.CanWarmPlayback);
        return PlayCoreAsync(nextTrack, sequence, next, Current is null || PlaybackRequested, true, background: background,
            directStream: directStream || background && warmupUnavailable);
    }

    public Task PreviousAsync() => PreviousAsync(background: false);

    private Task PreviousAsync(bool background) => RemoteActive ? SendRemoteAsync("previous") : MainThread.InvokeOnMainThreadAsync(() =>
    {
        RequirePlaybackControl();
        if (!Preparing && Position > 3)
        {
            FinishListening("skipped"); eventFinalized = false; eventStarted = null;
            listenRecorded = false; listenedSeconds = 0;
            return SeekAsync(0, background);
        }
        if (index <= 0) return Task.CompletedTask;
        if (!background) UserPlaybackRevision++;
        return PlayCoreAsync(queue[index - 1], queue, index - 1, PlaybackRequested, advance: true, background: background);
    });

    // Shuffle goes through the list's own songs first; the similar ones after its end wait for their turn.
    private int ShuffleEnd(int next)
    {
        var similar = IsSimilar(queue[next]) ? -1 : queue.FindIndex(next, IsSimilar);
        return similar < 0 ? queue.Count : similar;
    }

    /// <summary>The list itself goes on: it repeats, or shuffle starts it again or puts it back in order. The similar songs
    /// after its end leave, unless one is already playing; its next end finds new ones.</summary>
    private void DropSimilar()
    {
        var at = blending ? blendTarget : index;
        if (!QueueIdentity.Extended || at < 0 || at >= queue.Count || IsSimilar(queue[at])) return;
        queueSnapshot = null;
        for (var i = queue.Count - 1; i > at; i--) if (IsSimilar(queue[i])) queue.RemoveAt(i);
        QueueIdentity = new();
    }

    // A prepared recording takes the place of its entry, and stays a queued or a similar song.
    private MusicTrack TakePlace(MusicTrack entry, MusicTrack track)
    {
        foreach (var marked in new[] { manualQueue, QueueIdentity.Similar })
            if (marked.Remove(entry)) { track = track with { }; marked.Add(track); queueSnapshot = null; }
        return track;
    }

    // Songs added after the end of the chosen list are recorded as the app's choice, not as part of a playlist.
    private string SourceOf(MusicTrack track) => manualQueue.Contains(track) ? "queue"
        : IsSimilar(track) || queueSource == "search" ? "auto_dj" : queueSource;

    /// <summary>Shuffle off: the songs after the current one follow the list's own order again
    /// (queued songs stay first), like Spotify.</summary>
    private void RestoreOrder()
    {
        if (FollowingHost || Current is null || index < 0 || index >= queue.Count) return;
        var at = order.FindIndex(t => t.Id == queue[index].Id);
        if (at < 0) return;
        var manual = queue.Skip(index + 1).Where(manualQueue.Contains).ToList();
        var current = queue[index];
        queueSnapshot = null; queue.Clear(); queue.AddRange(order.Take(at));
        queue.Add(current); index = at;
        queue.AddRange(manual); queue.AddRange(order.Skip(at + 1));
    }

    public int AddToQueue(MusicTrack track, bool manual = true) => Enqueue([track], manual, playNext: false);

    public void AddToQueue(IEnumerable<MusicTrack> tracks, bool playNext) => Enqueue(tracks, manual: true, playNext: playNext);

    /// <summary>Queues songs where the music plays. Returns the other device's name when they went there, null when they play here.</summary>
    public async Task<string?> QueueSongsAsync(IReadOnlyList<MusicTrack> tracks, bool playNext = false)
    {
        var target = RemoteActive ? RemoteDeviceId : PeekDevice?.Id ?? "";
        if (target.Length == 0 || FollowingHost) { AddToQueue(tracks, playNext); return null; }
        var name = RemoteActive ? RemoteDeviceName : PeekDevice!.Name;
        if (session.Api is not { } api) throw new InvalidOperationException("Connect to the server to queue songs on another device.");
        // Each part of a long list goes in front of the one before it when it plays next.
        var parts = tracks.Chunk(1000);
        foreach (var part in playNext ? parts.Reverse() : parts)
            await api.QueueOnDeviceAsync(session.DeviceId, target, part.Select(t => t.Id).ToList(), QueueSongs.Names(part), playNext);
        // This device's copy of that queue shows the same songs.
        if (RemoteActive && RemoteDeviceId == target) AddToQueue(tracks, playNext);
        return name;
    }

    /// <summary>Music plays, or its list ended a moment ago: the next song starts as soon as there is one. Ten minutes of
    /// silence end the wait, so music never starts by itself later in the day.</summary>
    public bool GoingOn => PlaybackRequested || waitingForNext && DateTime.UtcNow - waitingSince < TimeSpan.FromMinutes(10);

    public Task ContinueQueueAsync(long revision) => MainThread.InvokeOnMainThreadAsync(() =>
    {
        if (!(waitingForNext ? GoingOn : nextWanted == UserPlaybackRevision)
            || UserPlaybackRevision != revision || Preparing || FollowingHost || RemoteActive || index + 1 >= queue.Count)
            return Task.CompletedTask;
        waitingForNext = false; nextWanted = null;
        PlaybackRequested = true;
        return NextSkippingUnavailableAsync(() => NextCoreAsync(background: true));
    });

    private int Enqueue(IEnumerable<MusicTrack> tracks, bool manual, bool playNext)
    {
        RequirePlaybackControl();
        if (queue.Count == 0 && Current is not null) { queue.Add(Current); index = 0; }
        var insertion = manual ? (blending ? blendTarget + 1 : index + 1) : queue.Count;
        if (!playNext)
            for (var i = insertion; i < queue.Count; i++) if (manualQueue.Contains(queue[i])) insertion = i + 1;
        var first = -1;
        var changed = false;
        foreach (var track in tracks)
        {
            var entry = manualQueue.FirstOrDefault(t => t.Id == track.Id);
            if (entry is not null)
            {
                var existing = queue.FindIndex(t => ReferenceEquals(t, entry));
                if (!playNext || existing < insertion)
                {
                    if (first < 0) first = existing;
                    continue;
                }
                queue.RemoveAt(existing);
            }
            else
            {
                entry = track with { };
                if (manual) manualQueue.Add(entry);
            }
            if (first < 0) first = insertion;
            queue.Insert(insertion++, entry);
            if (!manual && QueueIdentity.Extended) QueueIdentity.Similar.Add(entry);
            else if (!manual) order.Add(entry);
            changed = true;
        }
        if (changed)
        {
            queueSnapshot = null;
            if (manual) UserPlaybackRevision++;
            if (!blending) { CancelUpcoming(true); if (Playing) WarmNext(); }
            Changed?.Invoke();
        }
        return first;
    }
}
