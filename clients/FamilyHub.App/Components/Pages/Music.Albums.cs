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
    private (object? Source, int Count) libraryAlbumsSource;
    private int albumsShown = AlbumsGrid.Page;
    private List<LibraryAlbum> AllLibraryAlbums()
    {
        var source = (Session.Library as object, Session.Library.Count);
        if (!ReferenceEquals(libraryAlbumsSource.Source, source.Item1) || libraryAlbumsSource.Count != source.Count)
        {
            libraryAlbums = LibraryAlbums.Build(Session.Library);
            libraryAlbumsSource = source;
        }
        return libraryAlbums;
    }
    private (List<LibraryAlbum> Source, string Search, string Sort, List<LibraryAlbum> Result)? shownAlbums;
    private List<LibraryAlbum> ShownLibraryAlbums()
    {
        var all = AllLibraryAlbums();
        if (shownAlbums is { } cached && ReferenceEquals(cached.Source, all) && cached.Search == playlistSearch && cached.Sort == playlistSort)
            return cached.Result;
        var found = LibraryAlbums.Search(all, playlistSearch);
        List<LibraryAlbum> result = playlistSort switch
        {
            "Most songs" => found.OrderByDescending(a => a.Tracks.Count).ThenBy(a => a, Comparer<LibraryAlbum>.Create(LibraryAlbums.Order)).ToList(),
            "Artist" => found.OrderBy(a => a.Artist, StringComparer.CurrentCultureIgnoreCase).ThenBy(a => a, Comparer<LibraryAlbum>.Create(LibraryAlbums.Order)).ToList(),
            _ => found.ToList()
        };
        shownAlbums = (all, playlistSearch, playlistSort, result);
        return result;
    }

    private async Task OpenAlbum((string Name, string Artist, List<MusicTrack> Tracks, string Opener) album)
    {
        if (view == "Album") viewHistory.Visit(CurrentRoute, new("Album", Album: album));
        else albumOrigin = view == "Playlists" ? "Albums" : view == "Search" ? "Search" : "Home";
        selectedAlbum = album;
        albumSaveError = "";
        fullAlbum = preparedAlbum = null;
        albumFailed = albumMissing = false; albumWaiting = null;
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
            var result = await Session.HomeAlbumAsync(album.Tracks[0].Id, cancellationToken: token, artist: album.Artist);
            if (token.IsCancellationRequested || identity != AppearanceKey || view != "Album") return;
            await JS.InvokeVoidAsync("familyhub.focusIfWithin", "#album-lookup-status .fh-notice-action, .unified-song-list .song-primary, .unified-song-list .row-action", "view-title");
            if (token.IsCancellationRequested || view != "Album") return;
            fullAlbum = result;
            albumFailed = albumMissing = false;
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
            await Session.HomeAlbumAsync(album.Tracks[0].Id, full.Id, save: true, artist: album.Artist);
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
            await Session.CompleteAlbumAsync(album.Tracks[0].Id, album.Artist, complete: true);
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

    private Task OpenSavedAlbum() => SavedAlbum is { } playlist ? OpenPlaylist(playlist) : Task.CompletedTask;

    private Task PlayAlbum(int? position = null)
    {
        if ((albumLoading && position is null) || albumStarting || albumWaiting is not null || Player.FollowingHost || Player.RemoteActive || selectedAlbum is not { } album)
            return Task.CompletedTask;
        var start = position ?? 0;
        if (fullAlbum is not { } full) return PlayPlaylist(album.Tracks.Skip(start), "library");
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
                var playlist = await Session.HomeAlbumAsync(album.Tracks[0].Id, full.Id, artist: album.Artist);
                if (identity != AppearanceKey || view != "Album" || selectedAlbum != album || !Session.Connected
                    || request != playbackNoticeVersion || Player.UserPlaybackRevision != revision || Player.FollowingHost || Player.RemoteActive) return;
                preparedAlbum = playlist;
                if (start >= playlist.Tracks.Count) return;
                var positions = Enumerable.Range(start, playlist.Tracks.Count - start).ToList();
                albumWaiting = request;
                _ = FollowPlaylistPreparation(playlist, positions, [], revision, identity, requestedAt, request);
            }
            finally { albumStarting = false; }
        });
    }
}
