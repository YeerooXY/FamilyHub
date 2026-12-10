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
    private async Task FillRadioQueue(MusicPlaylist radio, MusicTrack seed, string identity, bool startedSeed, CancellationToken token)
    {
        var api = Session.Api!;
        var queued = Player.Queue.Select(t => t.Id).Append(seed.Id).ToHashSet();
        var songs = new HashSet<string> { Similarity.SongKey(seed) };
        var paused = false;
        var started = false;
        var revision = Player.UserPlaybackRevision;
        var currentId = Player.Current?.Id;
        bool Current() => !token.IsCancellationRequested && identity == AppearanceKey && Session.Connected && !Player.FollowingHost && !Player.RemoteActive
            && (started ? Player.Current is { } current && queued.Contains(current.Id) && Player.Queue.All(t => queued.Contains(t.Id))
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
                if (!started && candidates.Count > 0)
                {
                    if (!startedSeed && !Player.ReplaceUpcoming(seed.Id, candidates, source: "radio"))
                    {
                        await Task.Delay(1500, token);
                        continue;
                    }
                    started = true;
                    queued = Player.Queue.Select(t => t.Id).Append(seed.Id).ToHashSet();
                    songs = Player.Queue.Select(Similarity.SongKey).Append(Similarity.SongKey(seed)).ToHashSet();
                }
                foreach (var track in started ? candidates : [])
                    if (track is not null && songs.Add(Similarity.SongKey(track)) && queued.Add(track.Id)
                        && !Player.Queue.Any(t => t.Id == track.Id)) Player.AddToQueue(track, manual: false);
                var ready = playlist.Tracks.Count(t => Session.Resolve(t) is not null);
                var state = status.GetProperty("state").GetString();
                if (state == "error")
                {
                    error = started || startedSeed ? "Radio could not find more songs. Try another artist."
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
                    if (!started) error = startedSeed ? "Radio has no more songs ready. Retry from the radio playlist or choose another artist."
                        : "Radio has no songs ready. Your queue is unchanged. Retry from the radio playlist or choose another artist.";
                    return;
                }
                await Task.Delay(1500, token);
            }
        }
        catch (OperationCanceledException) when (token.IsCancellationRequested) { }
        catch (Exception) { if (Current()) { error = "Radio preparation was interrupted. Open the playlist to check its progress."; await InvokeAsync(StateHasChanged); } }
        finally { if (!token.IsCancellationRequested && identity == AppearanceKey) { if (!paused || !Current()) radioProgress = null; await InvokeAsync(StateHasChanged); } }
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
        if (startedSeed)
        {
            await Player.PlayAsync(seed, source: "radio", requestedAt: requestedAt);
            if (identity != AppearanceKey || Player.FollowingHost || Player.RemoteActive
                || Player.Current?.Id != seed.Id || Player.UserPlaybackRevision != revision + 1) return;
        }
        radioCancellation = new();
        _ = FillRadioQueue(radio, seed, identity, startedSeed, radioCancellation.Token);
        if (view == origin && selectedId == originPlaylist)
        {
            await JS.InvokeVoidAsync("familyhub.focus", "content");
            playerToolsOpen = false; playerExpanded = false; lyricsOpen = false;
            await OpenPlaylist(radio);
        }
    });
    // A song tapped in search plays as a radio: the song, a few more by the same artist from the library, then
    // Deezer's related songs (matched to library recordings where they exist), added while the first ones play.
    private async Task ExtendWithSimilar(MusicTrack seed)
    {
        if (!Session.Connected) return;
        var identity = AppearanceKey;
        // The radio belongs to this queue while it starts with the tapped song; playing something else ends it.
        // While the first song is still loading the queue can be empty, so found songs wait for it.
        bool Ours() => identity == AppearanceKey && !Player.FollowingHost && !Player.RemoteActive;
        bool Ready() => Player.Queue.FirstOrDefault()?.Id == seed.Id;
        var pending = new List<MusicTrack>();
        var started = false;
        void Drain()
        {
            if (!Ours() || !Ready() || pending.Count == 0) return;
            var added = false;
            foreach (var track in pending)
                if (!Player.Queue.Any(t => t.Id == track.Id || Similarity.SongKey(t) == Similarity.SongKey(track)))
                {
                    Player.AddToQueue(track, manual: false);
                    added = true;
                }
            pending.Clear();
            if (!added || started) return;
            started = true;
            _ = ContinuePreparedQueue(Player.UserPlaybackRevision);
        }
        try
        {
            await Session.SimilarAsync(seed, found => { pending.AddRange(found); Drain(); StateHasChanged(); });
            for (var wait = 0; pending.Count > 0 && Ours() && wait < 120; wait++)
            {
                await Task.Delay(500);
                Drain();
            }
            StateHasChanged();
        }
        catch (Exception failure) when (failure is FamilyHubApiException or HttpRequestException or OperationCanceledException)
        {
            // The queue keeps the song and its artist's library songs. The server logs why Deezer had no radio.
        }
    }
}
