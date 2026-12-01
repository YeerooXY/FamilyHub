using FamilyHub.App.Services;
using FamilyHub.Client.Core;
using Microsoft.AspNetCore.Components;
using Microsoft.JSInterop;

namespace FamilyHub.App.Components.Pages;

public partial class Music
{
    private string view = "Hub";
    private bool appSwitcherOpen;
    private string? pendingFocus, pendingReveal;

    private string SwitcherApp => view is "Hub" or "Wordle" or "Movies & TV" or "Files" or "Leaderboard" ? view : "Home";

    private async Task OpenAppSwitcher()
    {
        appSwitcherOpen = true;
        await JS.InvokeVoidAsync("familyhub.showDialog", "app-switcher", "switcher-app-0", "open-hub");
    }

    private async Task SwitchApp(string app)
    {
        await JS.InvokeVoidAsync("familyhub.closeDialog", "app-switcher", "content");
        appSwitcherOpen = false;
        var alreadyOnApp = view == app;
        await Navigate(app);
        pendingFocus = app == "Wordle" ? "daily-wordle-title" : "view-title";
        if (!alreadyOnApp) return;

        renderedView = null;
        if (app == "Movies & TV" && moviesView is not null)
        {
            if (movieRoute is not null) viewHistory.LeaveDetail(CurrentRoute, new(app));
            movieRoute = null;
            keepMovieInitialFocus = false;
            await moviesView.RestoreNavigation(null, keepFocus: true, showHome: true);
        }
        else if (app == "Files" && filesView is not null) await filesView.ShowHome();
    }

    private static readonly HashSet<string> LibraryViews = ["Library", "Playlists", "Downloads"];
    private async Task OpenSearchTab() { await Navigate("Search"); pendingFocus = await JS.InvokeAsync<bool>("familyhub.isPhone") ? "view-title" : "q"; }
    private sealed record ViewRoute(string Tab, string Playlist = "",
        (string Name, string Artist, List<MusicTrack> Tracks, string Opener)? Album = null, string? Movie = null);
    private readonly ViewHistory<ViewRoute> viewHistory = new();
    private MoviesView? moviesView;
    private FilesView? filesView;
    private string? movieRoute;
    private bool steppingHistory, keepMovieInitialFocus;
    private ViewRoute CurrentRoute => new(view, view == "Playlists" && Selected is not null ? selectedId : "",
        view == "Album" ? selectedAlbum : null, view == "Movies & TV" ? movieRoute : null);
    private string NavLabel(string tab) => L[tab == "Downloads" ? "Downloaded" : tab].Value;
    private string? lastRoute;
    [SupplyParameterFromQuery(Name = "view")] private string? RouteView { get; set; }
    protected override void OnParametersSet() => ApplyDeepLink();
    private void ApplyDeepLink()
    {
        if (lastRoute == Navigation.Uri) return;
        lastRoute = Navigation.Uri;
        var uri = new Uri(lastRoute);
        var target = uri.Fragment.TrimStart('#');
        if (target.Length == 0) target = RouteView ?? uri.AbsolutePath.Trim('/');
        if (target is "hub" or "wordle") { view = target == "hub" ? "Hub" : "Wordle"; pendingFocus = "content"; return; }
        // The leaderboard is its own app on the Apps screen.
        if (target is "leaderboard") { view = "Leaderboard"; pendingFocus = "content"; return; }
        var section = Uri.UnescapeDataString(target).ToLowerInvariant().Replace(' ', '-') switch
        {
            "artist-mappings" or "artist-mappings-title" => "artist-mappings-title",
            "review" or "song-review" or "songs-that-need-work" or "catalogue-review-title" => "catalogue-review-title",
            "stats" or "server-stats" or "server-work" or "stats-work-title" => "view-title",
            _ => null
        };
        if (section is null) return;
        // The server page is the admin-only Server section of Settings.
        view = "Preferences"; settingsSection = "server"; settingsDrilled = true;
        if (section == "artist-mappings-title") mappingsLoaded = mappingsOpen = true;
        pendingFocus = section;
        if (section != "view-title") pendingReveal = section;
    }
    private async Task<bool> StepBack()
    {
        if (appSwitcherOpen && await PlaybackInterop.InvokeOrAsync(JS, "familyhub.closeTopLayer", false, "app-switcher")) return true;
        if (view == "Movies & TV" && moviesView is not null && await moviesView.StepBack()) return true;
        if (await PlaybackInterop.InvokeOrAsync(JS, "familyhub.closeTopLayer", false)) return true;
        if (EntryScreen)
        {
            if (protectedProfile is not null && view != "Settings") { ClosePasswordCard(); StateHasChanged(); return true; }
            if (view != "Settings" || string.IsNullOrEmpty(Session.User) || Session.NeedsProfileSelection) return false;
            view = "Home"; StateHasChanged(); return true;
        }
        if (view == "Preferences") await BackFromSettings();
        else if (playerToolsOpen) await ClosePlayerTools();
        else if (lyricsOpen)
        {
            if (!await PlaybackInterop.TryInvokeVoidAsync(JS, "familyhub.press", "lyrics-close"))
            {
                SetLyricsOpen(false);
                pendingFocus = "show-queue";
            }
        }
        else if (playerExpanded) CollapsePlayer();
        else if (profileMenu) { profileMenu = false; pendingFocus = "profile-toggle"; }
        else if (view == "Playlists" && Selected is not null) await AllPlaylists();
        else if (viewHistory.CanBack) await StepHistory(false);
        else if (view != "Hub") await Navigate("Hub");
        else return false;
        StateHasChanged();
        return true;
    }
    private void RememberView(string tab)
    {
        if (view == tab) return;
        viewHistory.Visit(CurrentRoute, new(tab));
        view = tab;
        movieRoute = null;
        keepMovieInitialFocus = false;
    }
    private async Task Navigate(string tab)
    {
        if (tab != "Album") CancelAlbumLookup();
        if (tab != "Search") CancelSearch();
        initialPlaylistReviewIndex = null;
        if (tab == "Playlists" && view == tab && Selected is not null) await AllPlaylists();
        if (tab == "Preferences")
        {
            settingsSection = view switch { "Wordle" => "wordle", "Movies & TV" => "movies", _ => "general" };
            settingsDrilled = false;
            settingsQuery = "";
        }
        RememberView(tab);
        if (tab == "Playlists") selectedId = "";
        profileMenu = false; error = null; playbackRetry = null; genre = "";
        if (tab == "Settings") server = Session.Server;
        pendingFocus = tab == "Preferences" ? "view-title" : tab == "Settings" ? "server" : "content";
        await Task.CompletedTask;
    }
    private Task GoBack() => StepHistory(false);

    private async Task MovieNavigationChanged((string? Route, string Action) change)
    {
        if (view != "Movies & TV") return;
        if (change.Action == "browser-back")
        {
            await StepBack();
            return;
        }
        var current = CurrentRoute;
        movieRoute = change.Route;
        if (change.Action == "back") viewHistory.TryBack(current, out _);
        else if (change.Action == "open") viewHistory.Visit(current, CurrentRoute);
    }

    private async Task StepHistory(bool forward, bool header = false)
    {
        if (steppingHistory) return;
        if (header && !forward && appSwitcherOpen && await PlaybackInterop.InvokeOrAsync(JS, "familyhub.closeTopLayer", false, "app-switcher")) return;
        if (header && !forward && view == "Movies & TV" && moviesView is not null && await moviesView.StepBack()) return;
        var current = CurrentRoute;
        ViewRoute destination;
        if (!(forward ? viewHistory.TryForward(current, out destination) : viewHistory.TryBack(current, out destination))) return;
        steppingHistory = true;
        try
        {
            initialPlaylistReviewIndex = null;
            CancelSearch();
            CancelAlbumLookup();
            if (destination.Album is { } album && selectedAlbum != destination.Album)
            {
                selectedAlbum = album;
                fullAlbum = preparedAlbum = null;
                albumFailed = false; albumWaiting = null;
            }
            view = destination.Tab;
            if (view == "Preferences") settingsDrilled = false;
            movieRoute = destination.Movie;
            if (view == "Playlists") selectedId = destination.Playlist;
            profileMenu = false; error = null; playbackRetry = null;
            var arrow = header && !(forward ? viewHistory.CanForward : viewHistory.CanBack)
                ? (forward ? "header-forward" : "header-back") : null;
            keepMovieInitialFocus = view == "Movies & TV" && arrow is not null;
            if (view == "Movies & TV" && current.Tab == view && moviesView is not null)
            {
                await moviesView.RestoreNavigation(movieRoute, arrow is not null);
                if (arrow is not null && view == destination.Tab && movieRoute == destination.Movie) pendingFocus = arrow;
            }
            else
                pendingFocus = arrow ?? (view == "Home" && current.Album is { } previousAlbum ? previousAlbum.Opener :
                    view == "Playlists" && Selected is null && current.Playlist.Length > 0 &&
                    FilteredPlaylists().Any(playlist => PlaylistKey(playlist) == current.Playlist) ? "playlist-card-" + current.Playlist :
                    view is "Album" or "Playlists" or "Preferences" ? "view-title" : "content");
            if (view == "Album" && fullAlbum is null) _ = LoadAlbum();
        }
        finally { steppingHistory = false; }
    }
}
