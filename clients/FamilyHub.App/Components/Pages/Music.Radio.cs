using FamilyHub.App.Services;
using FamilyHub.Client.Core;
using Microsoft.AspNetCore.Components.Web;
using Microsoft.AspNetCore.Components;
using Microsoft.JSInterop;
using System.Net.Http.Json;

namespace FamilyHub.App.Components.Pages;

public partial class Music
{
    private CancellationTokenSource? radioCancellation;
    private string? radioProgress;
    private bool radioPaused => radioProgress?.StartsWith("Radio preparation paused", StringComparison.Ordinal) == true;
    // The normal library refresh is every three minutes; radio needs each new recording now.
    private async Task FillRadioQueue(MusicPlaylist radio, MusicTrack seed, string identity, bool startedSeed, MusicPlayer.PlayingList playing,
        CancellationToken token)
    {
        var api = Session.Api!;
        var queued = Player.Queue.Select(t => t.Id).Append(seed.Id).ToHashSet();
        var songs = new HashSet<string> { Similarity.SongKey(seed) };
        var paused = false;
        object? list = null; // the queue this radio fills, once its first songs are in it
        var revision = Player.UserPlaybackRevision;
        var currentId = Player.Current?.Id;
        bool Current() => !token.IsCancellationRequested && identity == AppearanceKey && Session.Connected && !Player.FollowingHost && !Player.RemoteActive
            && (list is not null ? ReferenceEquals(list, Player.QueueIdentity)
                                 : Player.Current?.Id == currentId && Player.UserPlaybackRevision == revision);
        try
        {
            while (Current())
            {
                var status = await api.RequestJsonAsync<System.Text.Json.JsonElement>(HttpMethod.Get, "/api/playlists/" + radio.Id + "/prepare", cancellationToken: token, background: true);
                if (!Current()) return;
                await Session.RefreshAsync(background: true);
                if (!Current()) return;
                var playlist = Session.Playlists.FirstOrDefault(p => PlaylistKey(p) == PlaylistKey(radio));
                if (playlist is null) return;
                // The radio playlist is already in similarity order; keep it (re-sorting by taste made radios jump between styles).
                var candidates = Session.AvailableRecommendations(playlist.Tracks.Select(Session.Resolve).OfType<MusicTrack>())
                    .Where(t => t.Id != seed.Id && Similarity.SongKey(t) != Similarity.SongKey(seed)).ToList();
                if (list is null && candidates.Count > 0)
                {
                    if (!startedSeed && !Player.ReplaceUpcoming(seed.Id, candidates, source: "radio", list: playing))
                    {
                        await Task.Delay(1500, token);
                        continue;
                    }
                    list = Player.QueueIdentity;
                    queued = Player.Queue.Select(t => t.Id).Append(seed.Id).ToHashSet();
                    songs = Player.Queue.Select(Similarity.SongKey).Append(Similarity.SongKey(seed)).ToHashSet();
                }
                var waiting = Player.Queue.Count;
                foreach (var track in list is not null ? candidates : [])
                    if (track is not null && songs.Add(Similarity.SongKey(track)) && queued.Add(track.Id)
                        && !Player.Queue.Any(t => t.Id == track.Id)) Player.AddToQueue(track, manual: false);
                if (Player.Queue.Count > waiting) _ = ContinuePreparedQueue(Player.UserPlaybackRevision);
                var ready = playlist.Tracks.Count(t => Session.Resolve(t) is not null);
                var state = status.GetProperty("state").GetString();
                if (state == "error")
                {
                    error = list is not null || startedSeed ? "Radio could not find more songs. Try another artist."
                        : "Radio could not find songs. Your queue is unchanged. Retry from the radio playlist or choose another artist.";
                    return;
                }
                paused = state is "paused" or "pausing";
                radioProgress = paused ? "Radio preparation paused. Resume in the playlist."
                    : playlist.Tracks.Count == 0 ? "Finding radio songs..."
                    : $"Radio: {ready} of {playlist.Tracks.Count} songs ready.";
                await InvokeAsync(StateHasChanged);
                var downloadQueued = status.TryGetProperty("download_after_matching", out var download) && download.ValueKind == System.Text.Json.JsonValueKind.True;
                if (paused || (state is "done" or "idle") && !downloadQueued)
                {
                    if (list is not null && !paused)
                    {
                        // The playlist has an end; the radio goes on with the artists in it.
                        var seeds = new RadioSeeds();
                        seeds.Asked(seed);
                        seeds.Add(candidates);
                        KeepRadioGoing(seeds);
                    }
                    else if (list is null) error = startedSeed ? "Radio has no more songs ready. Retry from the radio playlist or choose another artist."
                        : "Radio has no songs ready. Your queue is unchanged. Retry from the radio playlist or choose another artist.";
                    return;
                }
                await Task.Delay(1500, token);
            }
        }
        catch (OperationCanceledException) when (token.IsCancellationRequested) { }
        catch (Exception) { if (Current()) { error = "Radio preparation was interrupted. Open the playlist to check its progress."; await InvokeAsync(StateHasChanged); } }
        finally
        {
            playing.GoesOn = true;
            if (!musicDisposed) _ = TopUpQueue();
            if (!token.IsCancellationRequested && identity == AppearanceKey) { if (!paused || !Current()) radioProgress = null; await InvokeAsync(StateHasChanged); }
        }
    }
    private Task StartHomeRadio((MusicTrack Track, bool ArtistOnly) seed) => StartSongRadio(seed.Track, seed.ArtistOnly);
    private Task PlayHomeMix(List<MusicTrack> tracks) => PlayPlaylist(tracks, "radio");
    private Task StartSongRadio(MusicTrack seed, bool artistOnly) => !Session.Connected || Player.FollowingHost || busy ? Task.CompletedTask : Run(async () =>
    {
        var requestedAt = MusicPlayer.PlaybackTimestamp();
        radioCancellation?.Cancel(); radioCancellation?.Dispose(); radioProgress = null;
        var identity = AppearanceKey;
        var origin = view;
        var originPlaylist = selectedId;
        var revision = Player.UserPlaybackRevision;
        var currentId = Player.Current?.Id;
        bool RadioIsCurrent() => identity == AppearanceKey && !Player.FollowingHost && !Player.RemoteActive
            && Player.Current?.Id == currentId && Player.UserPlaybackRevision == revision;
        if (!RadioIsCurrent()) return;

        MusicPlaylist radio;
        radioProgress = "Finding radio songs...";
        try { radio = await Session.StartRadioAsync(Similarity.Artist(seed), artistOnly ? "" : Similarity.RadioTitle(seed)); }
        catch (Exception)
        {
            if (!RadioIsCurrent()) return;
            throw new InvalidOperationException("Radio is unavailable. Your queue is unchanged. Try again later or choose another artist.");
        }
        finally { radioProgress = null; }
        if (!RadioIsCurrent()) return;
        var startedSeed = currentId != seed.Id;
        var playing = new MusicPlayer.PlayingList { GoesOn = false };
        if (startedSeed)
        {
            await Player.PlayAsync(seed, source: "radio", requestedAt: requestedAt, list: playing);
            if (identity != AppearanceKey || Player.FollowingHost || Player.RemoteActive
                || Player.Current?.Id != seed.Id || Player.UserPlaybackRevision != revision + 1) return;
        }
        radioCancellation = new();
        _ = FillRadioQueue(radio, seed, identity, startedSeed, playing, radioCancellation.Token);
        if (view == origin && selectedId == originPlaylist)
        {
            await JS.InvokeVoidAsync("familyhub.focus", "content");
            playerToolsOpen = false; playerExpanded = false; lyricsOpen = false;
            await OpenPlaylist(radio);
        }
    });
    // A song tapped in search plays as a radio: the song, a few more by the same artist from the library, then
    // Deezer's related songs (matched to library recordings where they exist), added while the first ones play.
    // A radio never runs out: when few songs are left, the next artist it brought in is asked about in the same way.
    private void KeepRadioGoing(RadioSeeds seeds) => FeedQueue(new(async (_, _, append, token) =>
    {
        var found = false;
        for (var asked = 0; !found && asked < 5 && Session.Connected && seeds.Next() is { } seed; asked++)
        {
            try
            {
                await Session.SimilarAsync(seed, songs =>
                {
                    var known = Player.Queue.Select(Similarity.SongKey).ToHashSet();
                    var fresh = songs.Where(track => known.Add(Similarity.SongKey(track))).ToList();
                    if (fresh.Count == 0) return;
                    found = true;
                    seeds.Add(fresh);
                    append(fresh);
                }, token);
            }
            catch { seeds.Postpone(seed); throw; }
            seeds.Asked(seed);
        }
    }));
}
