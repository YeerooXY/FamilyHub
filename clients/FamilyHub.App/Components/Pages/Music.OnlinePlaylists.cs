using FamilyHub.App.Services;
using FamilyHub.Client.Core;
using Microsoft.JSInterop;

namespace FamilyHub.App.Components.Pages;

// Playlists on YouTube, Deezer and Spotify: found when a search is submitted, opened on their own page, saved through the editor.
public partial class Music
{
    private static readonly string[] PlaylistSites = ["spotify", "deezer", "youtube"];
    private string onlineQuery = "";
    private readonly Dictionary<string, List<OnlinePlaylist>> onlineFound = [];
    private List<OnlinePlaylist> onlinePlaylists = [];
    private int onlineWaiting;
    private List<LibraryAlbum> onlineAlbums = [];
    private bool findingAlbums;
    private CancellationTokenSource? onlineLookup;

    private OnlinePlaylist? selectedOnline;
    private OnlinePlaylistSongs? onlineSongs;
    private bool onlineLoading;
    private string? onlineError;
    private CancellationTokenSource? onlineOpening;

    private void FindPlaylists(string text)
    {
        if (text == onlineQuery && (onlineWaiting > 0 || onlinePlaylists.Count > 0)) return;
        ClearPlaylists();
        if (!Session.Connected || text.Length is < 2 or > 100) return;
        onlineQuery = text;
        var lookup = onlineLookup = new();
        onlineWaiting = PlaylistSites.Length;
        foreach (var site in PlaylistSites) _ = FindPlaylists(site, text, lookup.Token);
        findingAlbums = true;
        _ = FindAlbums(text, lookup.Token);
    }

    // Albums the library lacks, from the Albums search; the library's own albums already show as matches above.
    private async Task FindAlbums(string text, CancellationToken token)
    {
        List<CatalogueAlbum> found = [];
        try { found = await Session.SearchAlbumsAsync(text, token); }
        catch (OperationCanceledException) when (token.IsCancellationRequested) { return; }
        catch (Exception unexpected) { Session.Report("music", "music_unexpected_1", unexpected); } // Songs and playlists still show.
        await InvokeAsync(() =>
        {
            if (token.IsCancellationRequested) return;
            var owned = AllLibraryAlbums().Select(a => LibraryAlbumCatalogue.Key(a.Name, a.Artist)).ToHashSet();
            onlineAlbums = found.Where(a => !owned.Contains(LibraryAlbumCatalogue.Key(a.Name, a.Artist))).Take(12)
                .Select(a => new LibraryAlbum(a.Name, a.Artist, [], "deezer:" + a.Id, LibraryAlbums.LetterOf(a.Name))
                    { Total = a.Total, Cover = a.Cover, DeezerId = a.Id }).ToList();
            findingAlbums = false;
            StateHasChanged();
        });
    }

    private async Task FindPlaylists(string site, string text, CancellationToken token)
    {
        List<OnlinePlaylist> found = [];
        try { found = await Session.OnlinePlaylistsAsync(site, text, token); }
        catch (Exception unexpected) { Session.Report("music", "music_unexpected_1", unexpected); } // The other sites still show theirs.
        await InvokeAsync(() =>
        {
            if (token.IsCancellationRequested) return;
            onlineWaiting--;
            onlineFound[site] = found;
            // Shown together, so cards never move under a finger as another site answers.
            if (onlineWaiting == 0) onlinePlaylists = OnlinePlaylist.Mix(PlaylistSites.Select(name => onlineFound.GetValueOrDefault(name) ?? []));
            StateHasChanged();
        });
    }

    private void ClearPlaylists()
    {
        onlineLookup?.Cancel(); onlineLookup?.Dispose(); onlineLookup = null;
        onlineQuery = ""; onlineWaiting = 0;
        onlineFound.Clear(); onlinePlaylists = [];
        findingAlbums = false; onlineAlbums = [];
    }

    private async Task OpenOnlinePlaylist(OnlinePlaylist playlist)
    {
        ShowOnline(playlist);
        await Navigate("OnlinePlaylist");
        await LoadOnline();
    }

    private void ShowOnline(OnlinePlaylist playlist)
    {
        CancelOnline();
        selectedOnline = playlist;
        onlineSongs = null; onlineError = null;
    }

    private async Task LoadOnline()
    {
        if (onlineLoading || selectedOnline is not { } playlist || view != "OnlinePlaylist") return;
        var opening = onlineOpening = new();
        var identity = AppearanceKey;
        onlineLoading = true; onlineError = null;
        await InvokeAsync(StateHasChanged);
        try
        {
            var songs = await Session.OpenOnlinePlaylistAsync(playlist.Url, opening.Token);
            if (!opening.IsCancellationRequested && identity == AppearanceKey) onlineSongs = songs;
        }
        catch (Exception exception)
        {
            if (!opening.IsCancellationRequested && identity == AppearanceKey) onlineError = NoticeText.Error(exception, "This playlist could not be read. Try again.");
        }
        finally
        {
            if (!opening.IsCancellationRequested)
            {
                CancelOnline();
                await InvokeAsync(StateHasChanged);
            }
        }
    }

    private void CancelOnline()
    {
        onlineOpening?.Cancel(); onlineOpening?.Dispose(); onlineOpening = null;
        onlineLoading = false;
    }

    private async Task SaveOnlinePlaylist(OnlinePlaylist playlist)
    {
        await NewPlaylist();
        if (editing is { Playlist: null } target) editing = target with { Name = playlist.Name, Link = playlist.Url };
    }
}
