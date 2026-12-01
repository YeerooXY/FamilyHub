using FamilyHub.App.Services;
using FamilyHub.Client.Core;
using Microsoft.JSInterop;

namespace FamilyHub.App.Components.Pages;

public partial class Music
{
    private string filter = "", genre = "";
    private SongPlaylistPicker? playlistPicker;
    private ReportSong? reportSong;
    private void OpenReportSong((MusicTrack Track, string Opener) value) => reportSong?.Open(value.Track, value.Opener);
    private void OpenPlaylistPicker((MusicTrack Track, string Opener) value) => playlistPicker?.Open(value.Track, value.Opener);
    private AddSongs? addSongs;
    private IReadOnlyList<LibraryAddition> additionJobs = [];
    private string? additionIdentity;
    private IReadOnlyList<LibraryAddition> CurrentAdditionJobs => additionIdentity == AppearanceKey ? additionJobs : [];
    private void SetAdditionJobs(IReadOnlyList<LibraryAddition> jobs)
    {
        additionIdentity = AppearanceKey;
        additionJobs = jobs;
    }
    private bool showPlaybackCache;
    private bool busy;
    private string? error;
    private Func<Task>? playbackRetry;
    private long playbackNoticeVersion, shownConfirmation;
    private string? RecoveryLabel => error is not null
        ? playbackRetry is not null && !Player.FollowingHost ? "Retry playback"
            : searchFailed ? "Retry search" : null
        : Session.MessageLevel == "error" && Session.PlaybackMessage && Player.Current is not null && !Player.FollowingHost ? "Retry current song" : null;
    private Task RetryNotice() => error is not null && playbackRetry is { } retry ? RunPlayback(retry)
        : searchFailed ? Search() : TogglePlayback();

    private string ConnectionDetail => view switch
    {
        "Library" => "Reconnect to load your library.",
        "Playlists" => "Reconnect to update your playlists.",
        "Home" => "Reconnect to update Home and use radio.",
        _ => "Check your connection, or turn on Tailscale if you are away from home."
    };
    private bool reconnecting, connectFailed;
    private bool ConnectionLost => error is null && !Session.Connected && !Session.NeedsProfileSelection && Session.Api is not null
        && !string.IsNullOrEmpty(Session.User) && Session.DownloadingId is null && Session.MessageLevel == "warning";
    private async Task Reconnect()
    {
        if (reconnecting) return;
        reconnecting = true;
        try { await Session.ReconnectAsync(); }
        catch (Exception) { /* The session reports the failure; the notice below says what to do next. */ }
        finally { reconnecting = false; }
    }
    private async Task ResetLibraryNotice(bool hasSongs)
    {
        if (hasSongs)
        {
            genre = "";
            shown = ListPage;
            await ClearLibrarySearch();
        }
        else await Navigate(view == "Downloads" ? "Library" : Session.Connected ? "Search" : "Settings");
    }
    private void SelectDownloadSource(bool cache)
    {
        if (showPlaybackCache == cache) return;
        showPlaybackCache = cache;
        pendingFocus = cache ? "cached-downloads" : "kept-downloads";
        genre = "";
    }
    private async Task ClearLibrarySearch()
    {
        filter = "";
        await JS.InvokeVoidAsync("familyhub.focus", "library-filter");
    }
    private async Task Run(Func<Task> action)
    {
        if (busy) return;
        busy = true; error = null; playbackRetry = null; searchFailed = false;
        try { await action(); }
        catch (FamilyHubApiException failure) when (failure.RequiresSignIn && !EntryScreen)
        {
            await Session.ReconnectAsync();
            error = Session.Connected ? "Your session was restored. Try the action again." : NoticeText.Error(failure);
        }
        catch (Exception exception) { error = NoticeText.Error(exception); }
        finally { busy = false; }
    }
    private async Task KeepLibraryTrack(MusicTrack track)
    {
        if (view == "Downloads" && showPlaybackCache)
            await JS.InvokeVoidAsync("familyhub.closeDialog", "cache-song-" + track.Id + "-menu", "library-filter");
        await Download(track);
    }
    private Task RemoveDownload(MusicTrack track) => Run(async () =>
    { if (Player.Current?.Id == track.Id) await Player.StopAsync(); await JS.InvokeVoidAsync("familyhub.focus", "library-filter"); await Session.RemoveDownloadAsync(track); });
    private Task Download(MusicTrack track) => Session.KeptOnDevice(track) ? Task.CompletedTask : RunDeviceDownload([track]);
    private Task RunDeviceDownload(IEnumerable<MusicTrack> tracks) => Run(async () =>
    {
        try { await Session.DownloadAsync(tracks); }
        catch (Exception exception) { throw new InvalidOperationException(MusicSession.DownloadErrorMessage(exception) + " Try the download again.", exception); }
    });
}
