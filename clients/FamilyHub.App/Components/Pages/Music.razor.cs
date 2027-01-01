using FamilyHub.App.Services;
using FamilyHub.Client.Core;
using Microsoft.AspNetCore.Components.Web;
using Microsoft.AspNetCore.Components;
using Microsoft.JSInterop;
using System.Net.Http.Json;

namespace FamilyHub.App.Components.Pages;

public partial class Music
{
    private string? appearanceProfile;
    private bool musicDisposed;
    private bool chromeReady = !OperatingSystem.IsWindows();
    private bool preparingChrome;
    private readonly HashSet<string> spotifyAsked = [];
    private Task AnswerSpotify(bool value) => Run(async () => { await Session.SaveSpotifyStatusAsync(value); await JS.InvokeVoidAsync("familyhub.closeDialog", "spotify-question-dialog", view == "Preferences" ? "spotify-premium" : "profile-toggle"); });
    private AppRelease? startupUpdate;
    private bool updateFullScreen;
    // While the update downloads, the popup gives the whole window to the updater instead of staying a side panel.

    private void UpdateFullScreenChanged(bool value) { updateFullScreen = value; StateHasChanged(); }
    private AppRelease? serverRelease;
    private string? updateCheckOrigin, updateStatusError;
    private bool updateNoticeDismissed;
    private bool updateCheckInFlight, updateChecksStopped, updateFocusPending;
    private DateTime lastUpdateCheck;
    private string UpdateStatus => AppUpdater.Platform is null ? "Updates unavailable on this platform"
        : updateCheckOrigin != Session.Server || updateCheckInFlight && serverRelease is null ? "Checking for updates…"
        : updateStatusError is not null ? updateStatusError
        : serverRelease is { } release ? AppUpdater.CompareToInstalled(release) switch
        {
            > 0 => L["{0} available", release.Version].Value,
            < 0 => L["Installed version is newer than {0}", release.Version].Value,
            _ => L["Up to date ({0})", release.Version].Value
        }
        : "No release for this platform";

    [JSInvokable] public Task CheckForBackgroundUpdate(bool connectionRestored) => CheckStartupUpdate(Session.Server, !connectionRestored);
    private async Task CheckStartupUpdate(string origin, bool background = false)
    {
        if (updateChecksStopped || updateCheckInFlight || AppUpdater.Platform is null
            || (background && updateCheckOrigin == origin && DateTime.UtcNow - lastUpdateCheck < TimeSpan.FromMinutes(1))) return;
        updateCheckInFlight = true; lastUpdateCheck = DateTime.UtcNow;
        try
        {
            if (updateCheckOrigin != origin)
            {
                await SetAvailableUpdate(null);
                updateCheckOrigin = origin; serverRelease = null; updateStatusError = null;
                await InvokeAsync(StateHasChanged);
            }
            using var api = Session.Api is not null ? new FamilyHubApi(Session.Api.ServerOrigin) : null;
            var release = await AppUpdater.CheckAsync(api, PublicReleases);
            if (!updateChecksStopped && Session.Server == origin)
            {
                await SetAvailableUpdate(release is not null && AppUpdater.CompareToInstalled(release) > 0 ? release : null);
                serverRelease = release; updateStatusError = null;
                if (release is not null && AppUpdater.CompareToInstalled(release) > 0) _ = PrepareUpdateInBackground(release, origin);
            }
        }
        catch (FamilyHubApiException error) when (error.StatusCode == 404)
        {
            if (!updateChecksStopped && Session.Server == origin)
            {
                await SetAvailableUpdate(null);
                serverRelease = null; updateStatusError = null;
            }
        }
        catch (Exception error) when (error is HttpRequestException or FamilyHubApiException or OperationCanceledException or System.IO.InvalidDataException or System.Text.Json.JsonException)
        {
            if (!updateChecksStopped && Session.Server == origin)
                updateStatusError = serverRelease is { } last ? L["Could not refresh. Last seen: {0}", last.Version].Value : "Could not check for updates";
        }
        finally
        {
            updateCheckInFlight = false;
            if (!updateChecksStopped) await InvokeAsync(StateHasChanged);
        }
    }

    // Downloads the new version while nobody is listening, so installing it is one tap (or happens when the app closes).
    private async Task PrepareUpdateInBackground(AppRelease release, string origin)
    {
        using var api = Session.Api is not null ? new FamilyHubApi(Session.Api.ServerOrigin) : null;
        if (await BackgroundUpdate.PrepareAsync(api, PublicReleases, release, Player.Playing) && !updateChecksStopped && Session.Server == origin)
            await InvokeAsync(StateHasChanged);
    }
    private bool autoUpdate = BackgroundUpdate.Preference;
    private void SetAutoUpdate(ChangeEventArgs e)
    {
        autoUpdate = e.Value is true;
        BackgroundUpdate.Preference = autoUpdate;
        if (autoUpdate && startupUpdate is not null) _ = PrepareUpdateInBackground(startupUpdate, Session.Server);
    }

    private async Task SetAvailableUpdate(AppRelease? release)
    {
        if (release?.Version != startupUpdate?.Version)
        {
            if (startupUpdate is not null && release is null)
            {
                if (updateDialogOpened) await PlaybackInterop.TryInvokeVoidAsync(JS, "familyhub.closeDialog", "update-dialog");
                updateFocusPending = true;
            }
            updateNoticeDismissed = false; updateDialogOpened = false;
        }
        startupUpdate = release;
    }
    private bool updateDialogOpened;
    private void ShowAvailableUpdate(AppRelease release) { startupUpdate = release; updateNoticeDismissed = false; updateDialogOpened = false; }
    private async Task LaterUpdate() { updateNoticeDismissed = true; await JS.InvokeVoidAsync("familyhub.closeDialog", "update-dialog"); }
    private DotNetObjectReference<Music>? resizeReference;
    private bool updatePollingBound;
#if WINDOWS
    private static bool SupportsAppFullscreen => WindowsWindowChrome.AppFullscreenAvailable;
    private static bool AppFullscreen => WindowsWindowChrome.AppFullscreen;
#else
    private static bool SupportsAppFullscreen => false;
    private static bool AppFullscreen => false;
#endif
    private bool? renderedAppFullscreen;

    [JSInvokable]
    public async Task ToggleAppFullscreen()
    {
#if WINDOWS
        if (AppFullscreen)
            await JS.InvokeVoidAsync("familyhub.prepareAppFullscreenExit");
        await Microsoft.Maui.ApplicationModel.MainThread.InvokeOnMainThreadAsync(WindowsWindowChrome.ToggleAppFullscreen);
        await InvokeAsync(StateHasChanged);
#else
        await Task.CompletedTask;
#endif
    }
    [JSInvokable] public async Task ResizeSidebar(int width, bool collapsed) { sidebarWidth = Math.Clamp(width, 180, 420); sidebarCollapsed = collapsed; await JS.InvokeVoidAsync("familyhub.saveAppearance", AppearanceKey, theme, sidebarCollapsed, themeEffects, sidebarWidth); await InvokeAsync(StateHasChanged); }
    protected override async Task OnInitializedAsync()
    {
        Session.Changed += Changed; Session.UiActiveChanged += ActiveChanged; Player.Changed += PlayerChanged; Controls.Lost += PressLost; Session.RemotePressed += PressTaken;
        BackNavigation.Handler = async () => { var handled = false; await InvokeAsync(async () => handled = await StepBack()); return handled; };
        await Session.InitializeAsync(); server = Session.Server;
        GameLinks.Arrived += OpenSharedGame;
        if (GameLinks.PendingGame is { } shared) OpenSharedGame(shared);
    }

    // A shared puzzle link opened the app: show that game; the game screen takes the puzzle from GameLinks.
    private void OpenSharedGame(string route) => _ = InvokeAsync(() =>
    {
        if (musicDisposed || (route == GameLinks.Groceries ? "Groceries" : GameViews.FromRoute(route)) is not { } game) return;
        if (route == GameLinks.Groceries) GameLinks.OpenedGroceries();
        view = game;
        pendingFocus = "content";
        StateHasChanged();
    });
    private string? renderedView, appliedProfile;
    private ListenerPreferences? appliedPreferences;
    private bool wasDownloading, renderedSearching;
    private static string Aria(bool value) => value ? "true" : "false";
    // The opening screen plays once per launch. It stays for at least MinimumSplash and until the app is ready: the saved
    // profile is read, the first server check has settled (or 6 seconds passed) and the layout is prepared. It then
    // fades out over the app, so no half-loaded screen, empty list or connection notice shows first.
    private enum SplashState { Showing, Leaving, Gone }
    private static bool splashPlayed;
    private SplashState splash = splashPlayed ? SplashState.Gone : SplashState.Showing;
    private bool splashStarted;
    private const int MinimumSplash = 2800;
    private async Task RunSplash()
    {
        splashStarted = true;
        splashPlayed = true;
        await Task.WhenAll(Task.Delay(MinimumSplash), Task.WhenAny(Session.FirstConnection, Task.Delay(6000)));
        splash = SplashState.Leaving;
        await InvokeAsync(StateHasChanged);
        await Task.Delay(820);
        splash = SplashState.Gone;
        await InvokeAsync(StateHasChanged);
    }

    protected override async Task OnAfterRenderAsync(bool firstRender)
    {
        if (musicDisposed || !Session.UiActive && chromeReady) return;
        ValueTask<bool> RenderJs(string identifier, params object?[] args) => PlaybackInterop.TryInvokeVoidAsync(JS, identifier, args);
        // Screens laid out for a phone held upright stay upright on phones (owner, 13 Dec 2026); films still turn to landscape.
        FamilyHub.App.Services.PlayerScreen.SetPortrait(view is "Hub" or "Games" or "Leaderboard" || GameViews.Upright(view));
        var fullscreen = AppFullscreen;
        if (SupportsAppFullscreen && renderedAppFullscreen != fullscreen)
        {
            resizeReference ??= DotNetObjectReference.Create(this);
            if ((renderedAppFullscreen is not null || await RenderJs("familyhub.bindAppFullscreen", resizeReference))
                && await RenderJs("familyhub.refreshAppFullscreen", fullscreen)) renderedAppFullscreen = fullscreen;
        }
        var identity = string.IsNullOrEmpty(Session.User) || Session.NeedsProfileSelection ? "" : AppearanceKey;
        if (feedbackProfile != identity)
        {
            var scope = identity.Length == 0 ? "" : Convert.ToHexString(System.Security.Cryptography.SHA256.HashData(System.Text.Encoding.UTF8.GetBytes(identity)));
            if (await RenderJs("familyhub.feedback.useProfile", scope)) feedbackProfile = identity;
        }
        if (!EntryScreen && Session.MessageLevel == "success" && shownConfirmation != Session.MessageRevision)
        {
            shownConfirmation = Session.MessageRevision;
            await RenderJs("FamilyHubNotices.toast", Session.Message is { } confirmation ? L[confirmation].Value : null);
        }
        if (!chromeReady)
        {
            if (preparingChrome) return;
            preparingChrome = true;
            await ApplyLanguage();
            await RenderJs("familyhub.prepareChrome");
            chromeReady = true;
            await InvokeAsync(StateHasChanged);
            return;
        }
        if (wasDownloading && Session.DownloadingId is null)
            await RenderJs("familyhub.restoreFocus", "pause-download", view == "Playlists" && Selected is not null ? "keep-playlist" : "content");
        wasDownloading = Session.DownloadingId is not null;
        if (profileAvatarStart is { } avatarStart)
        {
            profileAvatarStart = null;
            await RenderJs("familyhub.centerProfileAvatar", avatarStart);
        }
        var screen = EntryScreen ? (Session.NeedsProfileSelection && view != "Settings" ? "profiles" : "connect") : view.ToLowerInvariant();
        if (renderedView != screen)
        {
            renderedView = screen;
            if (!await RenderJs("familyhub.view", screen) && renderedView == screen) renderedView = null;
        }
        if (pendingFocus is { } target && (!EntryScreen || target is not ("artist-mappings-title" or "catalogue-review-title" or "view-title")))
        {
            pendingFocus = null;
            if (!await RenderJs("familyhub.focus", target)) pendingFocus ??= target;
        }
        if (splash != SplashState.Showing) RefreshVisibleCatalogue();
        if (view == "Preferences" && settingsSearchTarget is { } settingTarget)
        {
            settingsSearchTarget = null;
            await RenderJs("familyhub.focusSetting", settingTarget);
        }
        if (AppUpdater.Platform is not null && !updateCheckInFlight && updateCheckOrigin != Session.Server)
            _ = CheckStartupUpdate(Session.Server);
        if (updateFocusPending)
        {
            updateFocusPending = false;
            await RenderJs("familyhub.restoreFocus", "settings-app-update", "settings-release-history");
            await RenderJs("familyhub.restoreFocus", "header-update", "profile-toggle");
        }
        if (startupUpdate is not null && !updateNoticeDismissed && !updateDialogOpened)
        { updateDialogOpened = true; await RenderJs("familyhub.showDialog", "update-dialog", "update-later"); }
        if (deletePlaylistOpen) { deletePlaylistOpen = false; await RenderJs("familyhub.showDialog", "delete-playlist-dialog", "cancel-delete-playlist"); }
        if (preloadOpen) { preloadOpen = false; await RenderJs("familyhub.showDialog", "preload-dialog", "preload-" + preloadQuality, "keep-playlist"); }
        await RenderJs("familyhub.syncChrome");
        await RenderJs("familyhub.observePanel");
        await RenderJs("familyhub.tintPlaylistHeader");
        await RenderJs("familyhub.observePlaylistHero");
        await RenderJs("familyhub.fitTitle");
        if (!playerExpanded) await RenderJs("familyhub.bindMiniSwipe");
        if (playerToolsOpen)
        {
            await RenderJs("familyhub.bindPopupSheet", "player-options", "player-options-close");
            if (refreshPlayerSongActions && playerBar is { } bar && Player.Current is not null)
            {
                refreshPlayerSongActions = false;
                await bar.RefreshSongActions();
            }
        }
        if (profileMenu) await RenderJs("familyhub.showDialog", "profile-menu", "profile-menu-close", "profile-toggle");
        if (!updatePollingBound)
        {
            resizeReference ??= DotNetObjectReference.Create(this);
            updatePollingBound = await RenderJs("familyhub.bindUpdatePolling", resizeReference);
        }
        await RenderJs("familyhub.bindSidebarResize", resizeReference);
        await UpdateSearchObserver();
        if (!EntryScreen && Session.Connected && Session.PlaybackPreferences.SpotifySubscribed is null && spotifyAsked.Add(Session.Server + "\n" + Session.User))
            await RenderJs("familyhub.showDialog", "spotify-question-dialog", "spotify-yes");
        if (themes.Count == 0) themes = await PlaybackInterop.InvokeOrAsync(JS, "familyhub.themeOptions", themes);
        if (Session.Ready && appearanceProfile != AppearanceKey)
        {
            var profile = AppearanceKey;
            playlistCollection = new([], []);
            var appearance = await PlaybackInterop.InvokeOrAsync<Appearance?>(JS, "familyhub.loadAppearance", null, profile);
            var collection = await PlaybackInterop.InvokeOrAsync<PlaylistCollection?>(JS, "familyhub.loadPlaylistCollection", null, profile);
            if (profile != AppearanceKey) return;
            if (appearance is not null && collection is not null)
            {
                appearanceProfile = profile;
                playlistCollection = collection;
                theme = appearance.Theme; sidebarCollapsed = appearance.Collapsed; themeEffects = appearance.Effects; sidebarWidth = appearance.Width;
                await InvokeAsync(StateHasChanged);
            }
        }
        if (splash == SplashState.Showing && !splashStarted && Session.Ready) _ = RunSplash();
        if (!EntryScreen && pendingReveal is { } reveal) { pendingReveal = null; await RenderJs("familyhub.revealWhenReady", reveal); }
        if (!string.IsNullOrEmpty(Session.User) && (appliedProfile != Session.Server + Session.User || appliedPreferences != Session.PlaybackPreferences))
        {
            if (appliedProfile != Session.Server + Session.User) unmutedVolume = Session.PlaybackPreferences.Volume > 0 ? Session.PlaybackPreferences.Volume : 1;
            appliedProfile = Session.Server + Session.User; appliedPreferences = Session.PlaybackPreferences;
            if (!Player.FollowingHost) { Player.AutoDj = appliedPreferences.AutoDj; Player.CrossfadeSeconds = appliedPreferences.CrossfadeSeconds; if (!Player.RemoteActive) Player.RepeatMode = appliedPreferences.RepeatMode; }
            await Player.SetVolumeAsync(MusicPlayer.KeepsOwnVolume ? 1 : appliedPreferences.Volume);
            if (!Player.FollowingHost && !Player.RemoteActive && Player.Shuffle != appliedPreferences.Shuffle) Player.ToggleShuffle();
        }
        if (renderedSearching != searching)
        {
            renderedSearching = searching;
            await RenderJs("familyhub.retainFocus", "q");
        }
        if (playlistTransitionPending) { playlistTransitionPending = false; await RenderJs("familyhub.finishPlaylistTransition"); }
    }
    private void Changed() => _ = InvokeAsync(StateHasChanged);
    private void ActiveChanged() { if (Session.UiActive) Changed(); }
    public void Dispose() { musicDisposed = true; queueFeed?.Stop(); navigationDelay?.Cancel(); CancelCatalogueVisit(); if (BackNavigation.Handler is not null) BackNavigation.Handler = null; updateChecksStopped = true; _ = PlaybackInterop.TryInvokeVoidAsync(JS, "familyhub.stopUpdatePolling"); resizeReference?.Dispose(); radioCancellation?.Cancel(); radioCancellation?.Dispose(); CancelAlbumLookup(); CancelSearch(); GameLinks.Arrived -= OpenSharedGame; Session.Changed -= Changed; Session.UiActiveChanged -= ActiveChanged; Player.Changed -= PlayerChanged; Controls.Lost -= PressLost; Session.RemotePressed -= PressTaken; }
}
