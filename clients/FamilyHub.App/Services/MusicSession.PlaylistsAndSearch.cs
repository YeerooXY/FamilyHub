using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using System.Text.Json.Serialization;
using FamilyHub.Client.Core;

namespace FamilyHub.App.Services;

public sealed partial class MusicSession
{
    private static string HomeRadioPath => $"/api/home/radio?offset={(int)DateTimeOffset.Now.Offset.TotalMinutes}";
    internal List<HomeRadioShortcut>? HomeRadioSnapshot(bool allowStale) =>
        ScreenData is { } cache && cache.TryRead<List<HomeRadioShortcut>>(ScreenDataCache.HomeRadio, out var saved, allowStale) ? saved : null;

    public async Task<List<HomeRadioShortcut>> HomeRadioAsync(CancellationToken cancellationToken)
    {
        var version = accountVersion;
        var cache = ScreenData;
        var revision = cache?.Revision ?? 0;
        using var timeout = CancellationTokenSource.CreateLinkedTokenSource(cancellationToken);
        timeout.CancelAfter(TimeSpan.FromSeconds(8));
        var result = await OnlineApi().RequestJsonAsync<HomeRadioResponse>(HttpMethod.Get,
            HomeRadioPath, cancellationToken: timeout.Token, background: true);
        EnsureCurrent(version);
        cancellationToken.ThrowIfCancellationRequested();
        cache?.Store(ScreenDataCache.HomeRadio, result.Shortcuts, revision);
        return result.Shortcuts;
    }

    /// <summary>Warms the server's lossless source lookup for an album the listener opened. Failure is silent: nothing waits on it.</summary>
    public async Task PrewarmSongSourcesAsync(string artist, string album)
    {
        if (!Connected || string.IsNullOrWhiteSpace(artist) || string.IsNullOrWhiteSpace(album)) return;
        try
        {
            using var timeout = new CancellationTokenSource(TimeSpan.FromSeconds(20));
            await OnlineApi().RequestJsonAsync<object>(HttpMethod.Post, "/api/songs/sources/prewarm", new { artist, album }, timeout.Token);
        }
        catch (Exception) { }
    }

    public async Task<MusicPlaylist> HomeAlbumAsync(string recordingId, string? albumId = null, CancellationToken cancellationToken = default, bool save = false, string? artist = null) =>
        (await AlbumCallAsync(albumId is null ? "/api/home/album" : save ? "/api/home/album/save" : "/api/home/album/play",
            AlbumAnchor.Of(recordingId), albumId, artist, cancellationToken)).Playlist;

    /// <summary>An album page call. The anchor is a library song, or a Deezer id for an album found by the Albums search.</summary>
    public async Task<(MusicPlaylist Playlist, AlbumRequestState? Request)> AlbumCallAsync(string path, AlbumAnchor anchor, string? albumId,
        string? artist, CancellationToken cancellationToken = default)
    {
        var version = accountVersion;
        using var timeout = CancellationTokenSource.CreateLinkedTokenSource(cancellationToken);
        // Deezer under each credited name, then MusicBrainz at about one request a second: allow 20 s.
        timeout.CancelAfter(TimeSpan.FromSeconds(20));
        var save = path == "/api/home/album/save";
        var response = await OnlineApi().RequestJsonAsync<RadioResponse>(HttpMethod.Post, path,
            new { recording_id = anchor.RecordingId, deezer_id = anchor.DeezerId, album_id = albumId, artist }, timeout.Token);
        EnsureCurrent(version);
        if (albumId is not null)
        {
            var playlist = response.Playlist;
            var all = Playlists.Concat(AlbumViews).Where(p => p.Id != playlist.Id || p.OwnerId != playlist.OwnerId).ToList();
            var index = Playlists.FindIndex(p => p.Id == playlist.Id && p.OwnerId == playlist.OwnerId);
            if (index >= 0 && !playlist.AlbumView) all.Insert(index, playlist); else all.Add(playlist);
            Playlists = all;
            if (save) PlaylistsEditRevision++;
            await SavePlaylistsAsync();
            EnsureCurrent(version);
        }
        return (response.Playlist, response.Request);
    }

    // The album catalogue (covers, song counts, release types) changes slowly while the server works through the
    // library, so it is read when Albums opens and at most every 10 minutes.
    public AlbumCatalogue? AlbumCatalogue { get; private set; }
    private DateTimeOffset albumCatalogueAt;

    public async Task<bool> RefreshAlbumCatalogueAsync(CancellationToken cancellationToken = default)
    {
        if (!Connected || AlbumCatalogue is not null && DateTimeOffset.UtcNow - albumCatalogueAt < TimeSpan.FromMinutes(10)) return false;
        var version = accountVersion;
        using var timeout = CancellationTokenSource.CreateLinkedTokenSource(cancellationToken);
        timeout.CancelAfter(TimeSpan.FromSeconds(20));
        var root = await OnlineApi().RequestJsonAsync<JsonElement>(HttpMethod.Get, "/api/albums/catalogue", cancellationToken: timeout.Token, background: true);
        EnsureCurrent(version);
        AlbumCatalogue = LibraryAlbumCatalogue.Parse(root);
        albumCatalogueAt = DateTimeOffset.UtcNow;
        return true;
    }

    /// <summary>Marks the catalogue for a fresh read, after an album was marked complete.</summary>
    public void ForgetAlbumCatalogue() => albumCatalogueAt = default;

    private sealed record CatalogueAlbumsResponse([property: JsonPropertyName("albums")] List<CatalogueAlbum> Albums);

    public async Task<List<CatalogueAlbum>> SearchAlbumsAsync(string query, CancellationToken cancellationToken = default)
    {
        var version = accountVersion;
        using var timeout = CancellationTokenSource.CreateLinkedTokenSource(cancellationToken);
        timeout.CancelAfter(TimeSpan.FromSeconds(12));
        var response = await OnlineApi().RequestJsonAsync<CatalogueAlbumsResponse>(HttpMethod.Get,
            "/api/albums/search?q=" + Uri.EscapeDataString(query), cancellationToken: timeout.Token);
        EnsureCurrent(version);
        return response.Albums ?? [];
    }

    /// <summary>Marks an album that no catalogue lists as complete for the whole family (or undoes it).</summary>
    public async Task CompleteAlbumAsync(string recordingId, string artist, bool complete)
    {
        var version = accountVersion;
        using var timeout = new CancellationTokenSource(TimeSpan.FromSeconds(12));
        await OnlineApi().RequestJsonAsync<System.Text.Json.JsonElement>(HttpMethod.Post, "/api/home/album/complete",
            new { recording_id = recordingId, artist, complete }, timeout.Token);
        EnsureCurrent(version);
    }

    /// <summary>"Song Radio": a new playlist of similar songs the server finds and downloads.</summary>
    public async Task<MusicPlaylist> StartRadioAsync(string artist, string title = "")
    {
        var version = accountVersion;
        var created = await OnlineApi().RequestJsonAsync<RadioResponse>(HttpMethod.Post, "/api/radio", new { artist, title });
        EnsureCurrent(version);
        Playlists.Add(created.Playlist); await SavePlaylistsAsync();
        return created.Playlist;
    }

    public async Task<MusicPlaylist> CreatePlaylistAsync(string name)
    {
        var version = accountVersion;
        var playlist = await OnlineApi().CreatePlaylistAsync(name);
        EnsureCurrent(version);
        Playlists.Add(playlist); await SavePlaylistsAsync();
        return playlist;
    }

    public async Task ImportPlaylistAsync(MusicPlaylist target, string provider, string url)
    {
        if (!target.CanEdit || target.Tracks.Count != 0) throw new InvalidOperationException("Choose an empty playlist you own.");
        if (provider is not ("spotify" or "youtube")) throw new ArgumentException("Invalid playlist provider.");
        var version = accountVersion;
        var response = await OnlineApi().RequestJsonAsync<ImportedPlaylist>(HttpMethod.Post,
            "/api/playlists/" + provider, new { url, target_id = target.Id, revision = target.Revision });
        EnsureCurrent(version);
        var index = Playlists.FindIndex(p => p.Id == target.Id && p.OwnerId == target.OwnerId);
        if (index >= 0) Playlists[index] = response.Playlist;
        await SavePlaylistsAsync();
    }

    public async Task EditPlaylistAsync(MusicPlaylist playlist, object mutation)
    {
        if (!playlist.CanEdit) throw new InvalidOperationException("Only the owner or a co-author can edit it.");
        var version = accountVersion;
        try
        {
            var updated = await OnlineApi().UpdatePlaylistAsync(playlist.Id, playlist.Revision, mutation, ownerId: playlist.OwnerId);
            EnsureCurrent(version);
            var index = Playlists.FindIndex(p => p.Id == playlist.Id && p.OwnerId == playlist.OwnerId);
            if (index < 0) { await RefreshAsync(); return; }
            Playlists[index] = updated;
            await SavePlaylistsAsync();
        }
        catch (FamilyHubApiException error) when (error.StatusCode == 409)
        { EnsureCurrent(version); await RefreshAsync(); throw new InvalidOperationException(error.Message); }
    }

    public async Task DeletePlaylistAsync(MusicPlaylist playlist)
    {
        if (!playlist.CanDelete) throw new InvalidOperationException("Only the owner or an admin can delete this playlist.");
        var version = accountVersion;
        try { await OnlineApi().DeletePlaylistAsync(playlist.Id, playlist.Revision, playlist.OwnerId); }
        catch (FamilyHubApiException error) when (error.StatusCode == 409)
        { EnsureCurrent(version); await RefreshAsync(); throw new InvalidOperationException(error.Message); }
        EnsureCurrent(version);
        Playlists.RemoveAll(p => p.Id == playlist.Id && p.OwnerId == playlist.OwnerId); await SavePlaylistsAsync();
    }

    private async Task SavePlaylistsAsync()
    {
        PlaylistsEditRevision++;
        var version = accountVersion;
        await catalogueRefresh.WaitAsync();
        try
        {
            if (version != accountVersion) return;
            playlistsChecked = default;
            if (Offline is not null) await Offline.SavePlaylistsAsync(Playlists);
        }
        finally { catalogueRefresh.Release(); }
        if (version != accountVersion) return;
        Changed?.Invoke();
        _ = RefreshCatalogueForViewAsync("Playlists", CancellationToken.None);
    }

    public async Task<List<MusicTrack>> SearchAsync(string query, CancellationToken cancellationToken = default) =>
        (await SearchPageAsync(query, 0, cancellationToken)).Tracks;

    public async Task<SearchPage> SearchPageAsync(string query, int offset, CancellationToken cancellationToken = default, bool background = false)
    {
        var version = accountVersion;
        var result = await OnlineApi().RequestJsonAsync<SearchPage>(HttpMethod.Post, "/api/search", new { query, offset }, cancellationToken, background);
        EnsureCurrent(version);
        return result;
    }

    public List<MusicTrack> AutoplayQueue(MusicTrack seed)
    {
        // Same artist only: the radio that follows brings related artists. A shared genre alone mixed
        // unrelated artists and languages (Prodigy led to TheFatRat, English songs to Hungarian ones).
        var seedKey = Similarity.SongKey(seed);
        var sameArtist = Library.Where(t => t.Id != seed.Id && Similarity.IsRecommendation(seed, t) && Similarity.SongKey(t) != seedKey)
            .DistinctBy(Similarity.SongKey).ToArray();
        return [seed, .. RankRecommendations(sameArtist).Take(3)];
    }

    private static IEnumerable<MusicTrack> MatchingSongs(MusicTrack seed, IEnumerable<MusicTrack> tracks)
    {
        var seedKey = Similarity.SongKey(seed);
        return tracks.Where(t => t.Id != seed.Id && Similarity.IsSimilar(seed, t) && Similarity.SongKey(t) != seedKey)
            .DistinctBy(Similarity.SongKey);
    }

    public async Task SimilarAsync(MusicTrack seed, Action<IEnumerable<MusicTrack>> append, CancellationToken cancellationToken = default)
    {
        if (!Connected) return;
        var version = accountVersion;
        var artist = Similarity.Artist(seed);
        if (artist.Length == 0) return;
        artist = artist[..Math.Min(artist.Length, 120)];
        var title = Similarity.RadioTitle(seed);
        title = title[..Math.Min(title.Length, 300)];
        int? offset = 0;
        using var timeout = CancellationTokenSource.CreateLinkedTokenSource(cancellationToken);
        timeout.CancelAfter(TimeSpan.FromSeconds(60));
        for (var page = 0; page < 7 && offset is not null; page++)
        {
            var result = await OnlineApi().RequestJsonAsync<Results>(HttpMethod.Post, "/api/recommendations",
                new { query = artist, seed_artist = artist, seed_title = title, offset = offset.Value }, timeout.Token, background: page > 0);
            EnsureCurrent(version);
            cancellationToken.ThrowIfCancellationRequested();
            var anchor = GenreNames.Key(seed.Genre) == "unsorted" ? seed with { Genre = result.SeedGenre } : seed;
            var fromDeezer = result.Tracks.Any(t => t.IsDeezerSuggestion);
            var candidates = fromDeezer || result.FromDeezer ? result.Tracks : MatchingSongs(anchor, result.Tracks);
            append(RankRecommendations(candidates.Where(t => t.Id != seed.Id && Similarity.SongKey(t) != Similarity.SongKey(seed))));
            offset = result.NextOffset > offset ? result.NextOffset : null;
        }
    }

    /// <summary>Public playlists found on one site.</summary>
    public async Task<List<OnlinePlaylist>> OnlinePlaylistsAsync(string site, string query, CancellationToken cancellationToken)
    {
        var version = accountVersion;
        var found = await OnlineApi().RequestJsonAsync<OnlinePlaylistList>(HttpMethod.Get,
            "/api/online-playlists?provider=" + site + "&q=" + Uri.EscapeDataString(query), null, cancellationToken, background: true);
        EnsureCurrent(version);
        return found.Results;
    }

    public async Task<OnlinePlaylistSongs> OpenOnlinePlaylistAsync(string url, CancellationToken cancellationToken)
    {
        var version = accountVersion;
        var found = await OnlineApi().RequestJsonAsync<OnlinePlaylistSongs>(HttpMethod.Post, "/api/online-playlists/open", new { url }, cancellationToken);
        EnsureCurrent(version);
        return found;
    }

    /// <summary>The artist's own songs, most played first, including releases that are not in the library yet.</summary>
    public async Task<ArtistSongs> ArtistSongsAsync(string artist, CancellationToken cancellationToken = default)
    {
        if (!Connected || artist.Length == 0) return new();
        var version = accountVersion;
        var result = await OnlineApi().RequestJsonAsync<ArtistSongs>(HttpMethod.Post, "/api/artist-songs",
            new { artist = artist[..Math.Min(artist.Length, 120)] }, cancellationToken, background: true);
        EnsureCurrent(version);
        return result;
    }
}
