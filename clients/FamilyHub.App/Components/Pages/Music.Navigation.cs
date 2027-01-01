using FamilyHub.App.Services;
using FamilyHub.Client.Core;
using Microsoft.AspNetCore.Components;
using Microsoft.JSInterop;

namespace FamilyHub.App.Components.Pages;

public partial class Music
{
    private string view = "Hub";
    private string? pendingFocus, pendingReveal;
    private CancellationTokenSource? navigationDelay, catalogueVisit;
    private (string View, FamilyHubApi? Api)? catalogueVisitKey;
    // Fitness stays loaded while another view is open, so a treadmill program keeps running when the player opens the queue.
    private static readonly string[] RetainableViews = ["Home", "Library", "Playlists", "Search", "Fitness"];
    private readonly List<string> recentViews = [];
    private string? recentProfile;
    private NavigationEvents? navigationEvents;
    private NavigationEvents NavigationInput => navigationEvents ??= new(this);

    // Let the debounced callback request the render after it commits the destination.
    private sealed class NavigationEvents(Music page) : IHandleEvent
    {
        public Task Navigate(string tab) => page.QueueNavigation(tab);
        public Task OpenSearch() => Navigate("Search");
        public Task OpenQuickPlay() => Navigate("Quick play");
        public EventCallback Tab(string tab) => EventCallback.Factory.Create(this, () => Navigate(tab));
        public Task HandleEventAsync(EventCallbackWorkItem callback, object? argument) => callback.InvokeAsync(argument);
    }

    private string ActiveSlot => view switch
    {
        "Playlists" when EditorOpen => "PlaylistEditor",
        "Playlists" when Selected is not null => "PlaylistDetail",
        "Downloads" => "Library",
        _ => view
    };

    private IEnumerable<string> ViewSlots => RetainableViews
        .Where(slot => slot == ActiveSlot || recentProfile == AppearanceKey && recentViews.Contains(slot))
        .Concat(RetainableViews.Contains(ActiveSlot) ? [] : new[] { ActiveSlot })
        .Concat(EditorOpen && ActiveSlot != "PlaylistEditor" ? ["PlaylistEditor"] : []);

    private void KeepView(string tab)
    {
        if (recentProfile != AppearanceKey)
        {
            recentViews.Clear();
            recentProfile = AppearanceKey;
        }
        if (tab == "Downloads") tab = "Library";
        if (!RetainableViews.Contains(tab)) return;
        recentViews.Remove(tab);
        recentViews.Add(tab);
        if (recentViews.Count > 3) recentViews.RemoveAt(0);
    }

    private async Task<bool> QueueNavigation(string tab)
    {
        navigationDelay?.Cancel();
        using var delay = new CancellationTokenSource();
        navigationDelay = delay;
        var profile = AppearanceKey;
        try { await Task.Delay(80, delay.Token); }
        catch (OperationCanceledException) when (delay.IsCancellationRequested) { return false; }
        finally { if (navigationDelay == delay) navigationDelay = null; }
        if (musicDisposed || profile != AppearanceKey) return false;
        await Navigate(tab);
        StateHasChanged();
        return true;
    }

    private void CancelCatalogueVisit()
    {
        catalogueVisit?.Cancel();
        catalogueVisit?.Dispose();
        catalogueVisit = null;
        catalogueVisitKey = null;
    }

    private void RefreshVisibleCatalogue()
    {
        var key = (view, Session.Connected ? Session.Api : null);
        if (catalogueVisitKey == key) return;
        CancelCatalogueVisit();
        catalogueVisitKey = key;
        if (EntryScreen || view is not ("Home" or "Library" or "Playlists" or "Search")) return;
        catalogueVisit = new();
        _ = Session.RefreshCatalogueForViewAsync(view, catalogueVisit.Token);
    }

    private string SwitcherApp => view is "Hub" or "Games" or "Movies & TV" or "Files" or "Leaderboard" or "Fitness" or "Groceries" or "Food" || GameViews.Is(view) ? HubApps.AppRoute(view) : "Home";

    // What stands at the top (owner, 29 Dec 2026): the home screen holds the profile picture, the settings and the update button;
    // every app has only a back arrow. Movies keeps its search beside it, and Music its search and its own home button.
    // The styles read these marks: "title" has the arrow beside its title on phones, "low" only shares the low strip of wide windows.
    private string Bar => view switch
    {
        "Hub" => "home",
        "Movies & TV" => "search",
        "Groceries" or "Food" or "Fitness" => "low",
        _ => SwitcherApp == "Home" ? "music" : "title"
    };
    private bool HasArrow => Bar is "title" or "low" or "search";

    // The arrow goes one step up: out of a page inside the app first, then from a game to Games and from an app to the home screen,
    // whatever was open before. Going up from the first screen forgets the way there, so Android's Back does not return to the app.
    private async Task StepFromHeader(bool forward)
    {
        if (forward || !HasArrow) { await StepHistory(forward, true); return; }
        if (view == "Movies & TV" && moviesView is not null && await moviesView.StepBack()) return;
        if (view == "Fitness" && await PlaybackInterop.InvokeOrAsync(JS, "fitnessBack", false)) return;
        if (view is "Groceries" or "Food" && await PlaybackInterop.InvokeOrAsync(JS, "groceriesBack", false)) return;
        if (view == "Wordle" && await PlaybackInterop.InvokeOrAsync(JS, "wordleBack", false)) return;
        if (view == "Sudoku" && await PlaybackInterop.InvokeOrAsync(JS, "sudokuBack", false)) return;
        var game = GameViews.Is(view);
        await Navigate(game ? "Games" : "Hub");
        viewHistory.Clear();
        if (game) viewHistory.Visit(new("Hub"), CurrentRoute);
    }

    private async Task OpenHub() => await QueueNavigation("Hub");
    private async Task OpenGroceries() => await QueueNavigation("Groceries");

    private WatchCall? watchCall;
    private async Task OpenWatch(string room)
    {
        if (view != "Movies & TV" && !await QueueNavigation("Movies & TV")) return;
        watchCall = new(Session.User, room);
        StateHasChanged();
    }

    private static readonly HashSet<string> LibraryViews = ["Library", "Playlists", "Downloads"];
    private sealed record ViewRoute(string Tab, string Playlist = "",
        (string Name, string Artist, List<MusicTrack> Tracks, string Opener)? Album = null, string? Movie = null, string? Artist = null, OnlinePlaylist? Online = null);
    private readonly ViewHistory<ViewRoute> viewHistory = new();
    private MoviesView? moviesView;
    private FilesView? filesView;
    private string? movieRoute;
    private bool steppingHistory, keepMovieInitialFocus;
    private ViewRoute CurrentRoute => new(view, view == "Playlists" && Selected is not null ? selectedId : "",
        view == "Album" ? selectedAlbum : null, view == "Movies & TV" ? movieRoute : null, view == "Artist" ? selectedArtist : null, view == "OnlinePlaylist" ? selectedOnline : null);
    private string NavLabel(string tab) => L[tab == "Downloads" ? "Downloaded" : tab].Value;
    private string? lastRoute;
    [SupplyParameterFromQuery(Name = "view")] private string? RouteView { get; set; }
    protected override void OnParametersSet() => ApplyDeepLink();
    private void ApplyDeepLink()
    {
        if (lastRoute == Navigation.Uri) return;
        navigationDelay?.Cancel();
        CancelCatalogueVisit();
        lastRoute = Navigation.Uri;
        var uri = new Uri(lastRoute);
        var target = uri.Fragment.TrimStart('#');
        if (target.Length == 0) target = RouteView ?? uri.AbsolutePath.Trim('/');
        if (target is "hub" or "games" || GameViews.FromRoute(target) is not null)
        {
            view = target switch { "hub" => "Hub", "games" => "Games", _ => GameViews.FromRoute(target)! };
            pendingFocus = "content";
            return;
        }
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
        navigationDelay?.Cancel();
        if (view == "Movies & TV" && moviesView is not null && await moviesView.StepBack()) return true;
        if (await PlaybackInterop.InvokeOrAsync(JS, "familyhub.closeTopLayer", false)) return true;
        if (view == "Fitness" && await PlaybackInterop.InvokeOrAsync(JS, "fitnessBack", false)) return true;
        if (view is "Groceries" or "Food" && await PlaybackInterop.InvokeOrAsync(JS, "groceriesBack", false)) return true;
        if (view == "Wordle" && await PlaybackInterop.InvokeOrAsync(JS, "wordleBack", false)) return true;
        if (view == "Sudoku" && await PlaybackInterop.InvokeOrAsync(JS, "sudokuBack", false)) return true;
        if (ActiveSlot == "PlaylistEditor") { await LeaveEditor(() => Task.CompletedTask); StateHasChanged(); return true; }
        if (EntryScreen)
        {
            if (protectedProfile is not null && view != "Settings") { ClosePasswordCard(); StateHasChanged(); return true; }
            if (view != "Settings" || string.IsNullOrEmpty(Session.User) || Session.NeedsProfileSelection) return false;
            view = "Home"; KeepView(view); pendingFocus = "view-title"; StateHasChanged(); return true;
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
        CancelCatalogueVisit();
        viewHistory.Visit(CurrentRoute, new(tab));
        view = tab;
        KeepView(tab);
        movieRoute = null;
        keepMovieInitialFocus = false;
    }
    private async Task Navigate(string tab)
    {
        navigationDelay?.Cancel();
        var profile = AppearanceKey;
        if (tab == "Playlists" && ActiveSlot == "PlaylistEditor" && !await LeaveEditor(() => Navigate(tab))) return;
        if (view != tab || tab == "Playlists" && Selected is not null)
            await PlaybackInterop.TryInvokeVoidAsync(JS, "familyhub.holdViewFocus", view);
        if (musicDisposed || profile != AppearanceKey) return;
        if (tab != "Album") CancelAlbumLookup();
        if (tab != "Artist") CancelArtistLookup();
        if (tab != "OnlinePlaylist") CancelOnline();
        if (tab != "Search") PauseSearch();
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
        pendingFocus = GameViews.TitleId(tab) ?? tab switch { "Games" => "games-title", "Settings" => "server", _ => "view-title" };
        if (tab == "Search") ResumeSearch();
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
        navigationDelay?.Cancel();
        if (steppingHistory) return;
        if (ActiveSlot == "PlaylistEditor")
        {
            var open = await LeaveEditor(() => forward ? StepHistory(true, header) : Task.CompletedTask);
            if (!open || !forward) return;
        }
        if (header && !forward && view == "Movies & TV" && moviesView is not null && await moviesView.StepBack()) return;
        if (header && !forward && view is "Groceries" or "Food" && await PlaybackInterop.InvokeOrAsync(JS, "groceriesBack", false)) return;
        var current = CurrentRoute;
        ViewRoute destination;
        if (!(forward ? viewHistory.TryForward(current, out destination) : viewHistory.TryBack(current, out destination))) return;
        steppingHistory = true;
        try
        {
            initialPlaylistReviewIndex = null;
            if (destination.Tab != "Search") PauseSearch();
            CancelAlbumLookup();
            if (destination.Album is { } album && selectedAlbum != destination.Album)
            {
                selectedAlbum = album;
                fullAlbum = preparedAlbum = null;
                albumFailed = albumMissing = false; albumWaiting = null; albumRequest = null; albumGetError = "";
            }
            CancelArtistLookup(); CancelOnline();
            if (destination.Online is { } online && selectedOnline != online) ShowOnline(online);
            if (destination.Artist is { } artist && selectedArtist != artist) ShowArtist(artist);
            if (view != destination.Tab)
            {
                await PlaybackInterop.TryInvokeVoidAsync(JS, "familyhub.holdViewFocus", view);
                CancelCatalogueVisit();
            }
            view = destination.Tab;
            KeepView(view);
            if (view == "Search") ResumeSearch();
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
                pendingFocus = arrow ?? (view is "Home" or "Playlists" && current.Album is { } previousAlbum ? previousAlbum.Opener :
                    view == "Playlists" && Selected is null && current.Playlist.Length > 0 &&
                    FilteredPlaylists().Any(playlist => PlaylistKey(playlist) == current.Playlist) ? "playlist-card-" + current.Playlist :
                    GameViews.TitleId(view) ?? (view == "Games" ? "games-title" : "view-title"));
            if (view == "Album" && fullAlbum is null) _ = LoadAlbum();
            if (view == "Artist" && artistSongs is null) _ = LoadArtist();
            if (view == "OnlinePlaylist" && onlineSongs is null) _ = LoadOnline();
        }
        finally { steppingHistory = false; }
    }
}
