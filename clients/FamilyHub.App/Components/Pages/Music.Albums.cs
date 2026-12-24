using FamilyHub.App.Services;
using FamilyHub.Client.Core;
using Microsoft.JSInterop;

namespace FamilyHub.App.Components.Pages;

public partial class Music
{
    private (string Name, string Artist, List<MusicTrack> Tracks, string Opener)? selectedAlbum;
    private MusicPlaylist? fullAlbum, preparedAlbum;
    private CancellationTokenSource? albumLookup;
    private bool albumLoading, albumFailed, albumMissing, albumStarting, albumSaving, albumCompleting;
    private string albumOrigin = "Home", albumSaveError = "";
    // Save as playlist (owner, 12 Dec 2026): the saved album is a normal playlist, so it shows in Playlists and the sidebar.
    private MusicPlaylist? SavedAlbum => fullAlbum is { Id.Length: > 0 } full
        ? Session.Playlists.FirstOrDefault(p => p.HomeAlbum == full.Id && IsPlaylistOwner(p)) : null;
    private long? albumWaiting;
    private MusicPlaylist? AlbumEntries => preparedAlbum is { } prepared
        ? Session.FindPlaylist(prepared.OwnerId, prepared.Id) ?? prepared : fullAlbum;

    // The Albums view: grouped once per library version (about 13,000 songs in a few milliseconds), then searched and sorted.
    private List<LibraryAlbum> libraryAlbums = [];
    private (object? Source, int Count, AlbumCatalogue? Catalogue) libraryAlbumsSource;
    private int albumsShown = AlbumsGrid.Page;
    private List<LibraryAlbum> AllLibraryAlbums()
    {
        var source = (Session.Library as object, Session.Library.Count, Session.AlbumCatalogue);
        if (!ReferenceEquals(libraryAlbumsSource.Source, source.Item1) || libraryAlbumsSource.Count != source.Count
            || !ReferenceEquals(libraryAlbumsSource.Catalogue, source.AlbumCatalogue))
        {
            // The server's catalogue adds covers and song counts, and hides singles and one-song albums nobody lists.
            libraryAlbums = LibraryAlbumCatalogue.Apply(LibraryAlbums.Build(Session.Library), Session.AlbumCatalogue,
                LibraryAlbums.LabelChannels(Session.Library));
            libraryAlbumsSource = source;
        }
        return libraryAlbums;
    }

    // Albums outside the library: the Albums search also asks Deezer, a moment after typing stops.
    private List<CatalogueAlbum> catalogueResults = [];
    private string catalogueQuery = "";
    private bool catalogueSearching, catalogueSearchFailed, catalogueRefreshing;
    private int catalogueRevision;
    private CancellationTokenSource? catalogueSearch;

    private void SetPlaylistFilter(string value)
    {
        playlistFilter = value;
        if (value != "Albums") return;
        _ = RefreshAlbumCatalogue();
        ScheduleCatalogueSearch();
    }

    private async Task RefreshAlbumCatalogue()
    {
        if (catalogueRefreshing) return;
        catalogueRefreshing = true;
        try
        {
            if (await Session.RefreshAlbumCatalogueAsync()) { catalogueRevision++; await InvokeAsync(StateHasChanged); }
        }
        catch (Exception unexpected) { Session.Report("music", "music_unexpected_1", unexpected); }   // Albums works from the library alone; the catalogue only adds covers and counts
        finally { catalogueRefreshing = false; }
    }

    private void ScheduleCatalogueSearch()
    {
        catalogueSearch?.Cancel(); catalogueSearch?.Dispose(); catalogueSearch = null;
        var query = playlistSearch.Trim();
        catalogueSearchFailed = false;
        if (query.Length < 2 || !Session.Connected || playlistFilter != "Albums")
        {
            catalogueResults = []; catalogueQuery = ""; catalogueSearching = false;
            return;
        }
        var search = catalogueSearch = new();
        catalogueSearching = true;
        _ = RunCatalogueSearch(query, search.Token);
    }

    private async Task RunCatalogueSearch(string query, CancellationToken token)
    {
        try
        {
            await Task.Delay(450, token);
            var found = await Session.SearchAlbumsAsync(query, token);
            if (token.IsCancellationRequested) return;
            catalogueResults = found; catalogueQuery = query;
        }
        catch (OperationCanceledException) when (token.IsCancellationRequested) { return; }
        catch (Exception) { if (token.IsCancellationRequested) return; catalogueResults = []; catalogueSearchFailed = true; }
        catalogueSearching = false;
        await InvokeAsync(StateHasChanged);
    }

    // Searched albums the library already has are left out: the library card above already opens them.
    private List<LibraryAlbum> FoundAlbums()
    {
        if (catalogueSearching || catalogueQuery != playlistSearch.Trim()) return [];
        var owned = AllLibraryAlbums().Select(a => LibraryAlbumCatalogue.Key(a.Name, a.Artist)).ToHashSet();
        return catalogueResults.Where(a => !owned.Contains(LibraryAlbumCatalogue.Key(a.Name, a.Artist)))
            .Select(a => new LibraryAlbum(a.Name, a.Artist, [], "deezer:" + a.Id, LibraryAlbums.LetterOf(a.Name))
                { Total = a.Total, Cover = a.Cover, DeezerId = a.Id }).ToList();
    }
    private (List<LibraryAlbum> Source, string Search, string Sort, List<LibraryAlbum> Result)? shownAlbums;
    private List<LibraryAlbum> ShownLibraryAlbums()
    {
        var all = AllLibraryAlbums();
        if (shownAlbums is { } cached && ReferenceEquals(cached.Source, all) && cached.Search == playlistSearch && cached.Sort == playlistCollection.AlbumSort)
            return cached.Result;
        var found = LibraryAlbums.Search(all, playlistSearch);
        List<LibraryAlbum> result = playlistCollection.AlbumSort switch
        {
            "Most songs" => found.OrderByDescending(a => a.Tracks.Count).ThenBy(a => a, Comparer<LibraryAlbum>.Create(LibraryAlbums.Order)).ToList(),
            "Artist" => found.OrderBy(a => a.Artist, StringComparer.CurrentCultureIgnoreCase).ThenBy(a => a, Comparer<LibraryAlbum>.Create(LibraryAlbums.Order)).ToList(),
            _ => found.ToList()
        };
        shownAlbums = (all, playlistSearch, playlistCollection.AlbumSort, result);
        return result;
    }

    private async Task OpenAlbum((string Name, string Artist, List<MusicTrack> Tracks, string Opener) album)
    {
        if (view == "Album") viewHistory.Visit(CurrentRoute, new("Album", Album: album));
        else albumOrigin = view == "Playlists" ? "Albums" : view == "Search" ? "Search" : "Home";
        selectedAlbum = album;
        albumSaveError = "";
        fullAlbum = preparedAlbum = null;
        albumFailed = albumMissing = false; albumWaiting = null; albumRequest = null; albumGetError = "";
        _ = Session.PrewarmSongSourcesAsync(album.Artist, album.Name);
        await Navigate("Album");
        pendingFocus = "view-title";
        await LoadAlbum();
    }

    private async Task LoadAlbum()
    {
        if (!Session.Connected || albumLoading || view != "Album" || selectedAlbum is not { } album) return;
        albumLookup = new();
        var token = albumLookup.Token;
        var identity = AppearanceKey;
        albumLoading = true;
        await InvokeAsync(StateHasChanged);
        try
        {
            var (result, request) = await Session.AlbumCallAsync("/api/home/album", AlbumMarker.Anchor(album.Tracks), null, album.Artist, token);
            albumRequest = request;
            if (token.IsCancellationRequested || identity != AppearanceKey || view != "Album") return;
            await JS.InvokeVoidAsync("familyhub.focusIfWithin", "#album-lookup-status .fh-notice-action, .unified-song-list .song-primary, .unified-song-list .row-action", "view-title");
            if (token.IsCancellationRequested || view != "Album") return;
            fullAlbum = result;
            albumFailed = albumMissing = false;
            WatchAlbumRequest();
        }
        // No catalogue having an album is an answer, not a failure: say so in the summary and offer no Retry (12 Dec 2026).
        catch (FamilyHubApiException failure) when (failure.ErrorCode == "album_not_found") { if (!token.IsCancellationRequested && identity == AppearanceKey) albumMissing = true; }
        catch (Exception) { if (!token.IsCancellationRequested && identity == AppearanceKey) albumFailed = true; }
        finally
        {
            if (!token.IsCancellationRequested)
            {
                CancelAlbumLookup();
                await InvokeAsync(StateHasChanged);
            }
        }
    }

    private void CancelAlbumLookup()
    {
        albumLookup?.Cancel(); albumLookup?.Dispose(); albumLookup = null;
        albumLoading = false;
    }

    private async Task SaveAlbum()
    {
        if (albumSaving || SavedAlbum is not null || fullAlbum is not { } full || selectedAlbum is not { } album || !Session.Connected) return;
        albumSaving = true; albumSaveError = "";
        try
        {
            await Session.AlbumCallAsync("/api/home/album/save", AlbumMarker.Anchor(album.Tracks), full.Id, album.Artist);
            if (view == "Album" && selectedAlbum == album)
            {
                await JS.InvokeVoidAsync("FamilyHubNotices.toast", L["Saved {0} as a playlist.", album.Name].Value);
                pendingFocus = "album-open-playlist";
            }
        }
        catch (FamilyHubApiException failure) when (failure.RequiresSignIn)
        {
            await Session.ReconnectAsync();
            albumSaveError = Session.Connected ? "Your session was restored. Try the action again." : NoticeText.Error(failure);
        }
        catch (Exception exception) { albumSaveError = NoticeText.Error(exception); }
        finally { albumSaving = false; }
    }

    // Mark as complete: the server lists the library songs as the whole album from now on, so the page reloads as a
    // complete album and focus moves to Save as playlist, which replaces the button.
    private async Task MarkAlbumComplete()
    {
        if (albumCompleting || selectedAlbum is not { } album || !Session.Connected) return;
        albumCompleting = true; albumSaveError = "";
        try
        {
            await Session.CompleteAlbumAsync(AlbumMarker.Songs(album.Tracks)[0].Id, album.Artist, complete: true);
            Session.ForgetAlbumCatalogue();
            if (view == "Album" && selectedAlbum == album)
            {
                albumCompleting = false;
                await LoadAlbum();
                pendingFocus = fullAlbum is not null ? "album-save" : "play-album";
            }
        }
        catch (FamilyHubApiException failure) when (failure.RequiresSignIn)
        {
            await Session.ReconnectAsync();
            albumSaveError = Session.Connected ? "Your session was restored. Try the action again." : NoticeText.Error(failure);
        }
        catch (Exception exception) { albumSaveError = NoticeText.Error(exception); }
        finally { albumCompleting = false; }
    }

    // Get album (owner, 12 Dec 2026): a torrent of the whole album first, else the songs one by one. While the
    // download runs, the page asks the server every 20 seconds and picks up the songs as they arrive.
    private AlbumRequestState? albumRequest;
    private bool albumGetting;
    private string albumGetError = "";
    private CancellationTokenSource? albumRequestWatch;

    private async Task GetAlbum()
    {
        if (albumGetting || albumRequest is { Active: true } || fullAlbum is not { } full || selectedAlbum is not { } album || !Session.Connected) return;
        albumGetting = true; albumGetError = "";
        try
        {
            var (_, request) = await Session.AlbumCallAsync("/api/home/album/get", AlbumMarker.Anchor(album.Tracks), full.Id, album.Artist);
            if (view != "Album" || selectedAlbum != album) return;
            albumRequest = request ?? new("songs");
            pendingFocus = "play-album";   // Get album leaves while the download runs; Play is the next control
            WatchAlbumRequest();
        }
        catch (FamilyHubApiException failure) when (failure.RequiresSignIn)
        {
            await Session.ReconnectAsync();
            albumGetError = Session.Connected ? "Your session was restored. Try the action again." : NoticeText.Error(failure);
        }
        catch (Exception exception) { albumGetError = NoticeText.Error(exception); }
        finally { albumGetting = false; }
    }

    // Songs fetched one by one arrive over minutes, so the page keeps checking while any are still missing.
    private bool AlbumStillArriving(AlbumRequestState? request) =>
        request is { Active: true } || request is { State: "songs" } && fullAlbum is { } full && full.Tracks.Any(t => t.State != "saved");

    private void WatchAlbumRequest()
    {
        albumRequestWatch?.Cancel(); albumRequestWatch?.Dispose(); albumRequestWatch = null;
        if (!AlbumStillArriving(albumRequest) || selectedAlbum is not { } album) return;
        var watch = albumRequestWatch = new();
        _ = FollowAlbumRequest(album, watch.Token);
    }

    private async Task FollowAlbumRequest((string Name, string Artist, List<MusicTrack> Tracks, string Opener) album, CancellationToken token)
    {
        try
        {
            while (!token.IsCancellationRequested)
            {
                await Task.Delay(TimeSpan.FromSeconds(20), token);
                if (view != "Album" || selectedAlbum != album || !Session.Connected) return;
                var (result, request) = await Session.AlbumCallAsync("/api/home/album", AlbumMarker.Anchor(album.Tracks), null, album.Artist, token);
                if (token.IsCancellationRequested || view != "Album" || selectedAlbum != album) return;
                fullAlbum = result; albumRequest = request;
                await InvokeAsync(StateHasChanged);
                if (!AlbumStillArriving(request)) return;
            }
        }
        catch (OperationCanceledException) { }
        catch (Exception unexpected) { Session.Report("music", "music_unexpected_2", unexpected); }   // the next visit reads the state again
    }

    private Task OpenSavedAlbum() => SavedAlbum is { } playlist ? OpenPlaylist(playlist) : Task.CompletedTask;

    private Task PlayAlbum(int? position = null)
    {
        if ((albumLoading && position is null) || albumStarting || albumWaiting is not null || Player.FollowingHost || Player.RemoteActive || selectedAlbum is not { } album)
            return Task.CompletedTask;
        var start = position ?? 0;
        if (fullAlbum is not { } full) return PlayPlaylist(AlbumMarker.Songs(album.Tracks).Skip(start), "library");
        var entries = AlbumEntries ?? full;
        if (!Session.Connected || entries.Tracks.All(t => Session.Resolve(t) is not null))
            return PlayPlaylist(entries.Tracks.Skip(start).Select(Session.Resolve).OfType<MusicTrack>(), "library");

        return RunPlaybackAt(async requestedAt =>
        {
            if (view != "Album" || selectedAlbum != album || albumStarting) return;
            albumStarting = true;
            var identity = AppearanceKey;
            var revision = Player.UserPlaybackRevision;
            var request = playbackNoticeVersion;
            try
            {
                var (playlist, _) = await Session.AlbumCallAsync("/api/home/album/play", AlbumMarker.Anchor(album.Tracks), full.Id, album.Artist);
                if (identity != AppearanceKey || view != "Album" || selectedAlbum != album || !Session.Connected
                    || request != playbackNoticeVersion || Player.UserPlaybackRevision != revision || Player.FollowingHost || Player.RemoteActive) return;
                preparedAlbum = playlist;
                if (start >= playlist.Tracks.Count) return;
                var positions = Enumerable.Range(start, playlist.Tracks.Count - start).ToList();
                albumWaiting = request;
                _ = FollowPlaylistPreparation(playlist, positions, [], new() { GoesOn = false }, identity, requestedAt, request);
            }
            finally { albumStarting = false; }
        });
    }
}
