using FamilyHub.App.Services;
using FamilyHub.Client.Core;
using Microsoft.AspNetCore.Components.Web;
using Microsoft.AspNetCore.Components;
using Microsoft.JSInterop;
using System.Net.Http.Json;

namespace FamilyHub.App.Components.Pages;

public partial class Music
{
    private Task ClearHistory() => Run(async () =>
    {
        try { await Session.ClearListeningHistoryAsync(); }
        catch (Exception failure) when (failure is FamilyHubApiException { RequiresSignIn: false } or HttpRequestException or IOException)
        {
            error = "Could not clear listening history. Try again.";
            return;
        }
        await JS.InvokeVoidAsync("familyhub.closeDialog", "clear-history-dialog", "clear-history");
    });
    private bool deletePlaylistOpen;
    private void OpenDeletePlaylist() { if (Session.Connected && !busy) { error = ""; deletePlaylistOpen = true; } }
    private Task DeletePlaylist() => Run(async () =>
    {
        if (Selected is not { CanDelete: true } playlist) return;
        await Session.DeletePlaylistAsync(playlist);
        var key = PlaylistKey(playlist);
        playlistCollection.Pinned.Remove(key);
        playlistCollection.Recent.Remove(key);
        playlistCollection.Orders.Remove(key);
        await SavePlaylistCollection();
        selectedId = "";
        await JS.InvokeVoidAsync("familyhub.closeDialog", "delete-playlist-dialog", "create-playlist");
        pendingFocus = "create-playlist";
    });
    private bool preloadOpen;
    private string preloadQuality = "max";
    private List<MusicTrack> preloadTracks = [];
    private List<MusicTrack> PlaylistDeviceTracks(MusicPlaylist playlist) =>
        playlist.Tracks.Select(Session.Resolve).OfType<MusicTrack>().DistinctBy(t => t.Id).ToList();
    private void OpenPreload()
    {
        if (!Session.Connected || busy || Session.DownloadingId is not null || Selected is not { } playlist
            || playlist.Tracks.Any(track => !Session.OnServer(track))) return;
        preloadTracks = PlaylistDeviceTracks(playlist).Where(track => !Session.KeptOnDevice(track)).ToList();
        if (preloadTracks.Count == 0) return;
        preloadQuality = Session.DownloadQuality; error = null; preloadOpen = true;
    }
    private Task OpenRemovePlaylistDownloads() =>
        JS.InvokeVoidAsync("familyhub.showDialog", "remove-playlist-downloads", "cancel-remove-playlist-downloads", "keep-playlist").AsTask();
    private Task CloseRemovePlaylistDownloads() =>
        JS.InvokeVoidAsync("familyhub.closeDialog", "remove-playlist-downloads", "keep-playlist").AsTask();
    private Task RemovePlaylistDownloads() => Run(async () =>
    {
        if (Selected is not { } playlist || Session.DownloadingId is not null) return;
        var tracks = PlaylistDeviceTracks(playlist).Where(Session.KeptOnDevice).ToList();
        await CloseRemovePlaylistDownloads();
        if (tracks.Any(track => track.Id == Player.Current?.Id)) await Player.StopAsync();
        await Session.RemoveDownloadsAsync(tracks);
    });
    private bool playlistTransitionPending;
    private int? initialPlaylistReviewIndex;
    private string selectedId = "";
    private string playlistFilter = "All", playlistSearch = "";
    /// <summary>What this device remembers about a profile's playlists: pinned and recent ones, the order chosen inside each
    /// playlist ("-" in front of the column: descending), and the orders of the playlists and the albums.</summary>
    public sealed record PlaylistCollection(List<string> Pinned, List<string> Recent)
    {
        public Dictionary<string, string> Orders { get; init; } = [];
        public string Sort { get; set; } = "Recent";
        public string AlbumSort { get; set; } = "Alphabetical";
    }
    private PlaylistCollection playlistCollection = new([], []);
    private string songSearch = "";
    private bool songSearchOpen;
    // The order chosen in a playlist stays until it is changed there (24 Dec 2026: every visit went back to the playlist's own order).
    private (string Sort, bool Descending) SongOrder => !playlistCollection.Orders.TryGetValue(selectedId, out var order) ? (PlaylistSongs.OwnOrder, false)
        : order.StartsWith('-') ? (order[1..], true) : (order, false);
    private Task SortSongs((string Sort, bool Descending) order)
    {
        if (order.Sort == PlaylistSongs.OwnOrder) playlistCollection.Orders.Remove(selectedId);
        else playlistCollection.Orders[selectedId] = (order.Descending ? "-" : "") + order.Sort;
        return SavePlaylistCollection();
    }
    private int playlistLimit = ListPage;
    private void ToggleSongSearch()
    {
        songSearchOpen = !songSearchOpen;
        if (!songSearchOpen) { songSearch = ""; }
        pendingFocus = songSearchOpen ? "playlist-song-search" : "playlist-song-search-toggle";
    }
    private void PlaylistSearchKey(KeyboardEventArgs args)
    {
        if (args.Key == "Escape") { songSearch = ""; pendingFocus = "playlist-song-search"; }
    }
    private void AppendPlaylistPage(string playlist, int limit)
    {
        if (view == "Playlists" && playlist == selectedId && limit == playlistLimit) playlistLimit += ListPage;
    }
    private IEnumerable<MusicPlaylist> FilteredPlaylists()
    {
        var text = playlistSearch.Trim();
        var comparison = System.Globalization.CultureInfo.CurrentCulture.CompareInfo;
        const System.Globalization.CompareOptions options = System.Globalization.CompareOptions.IgnoreCase | System.Globalization.CompareOptions.IgnoreNonSpace;
        var playlists = Session.Playlists.Where(p =>
            (playlistFilter switch
            {
                "Mine" => IsPlaylistOwner(p),
                "Shared with me" => !IsPlaylistOwner(p) && (p.Shared || p.CoAuthors.Contains(Session.User)),
                "Radio & mixes" => p.Radio || p.SourceUrl?.StartsWith("familyhub-radio:", StringComparison.Ordinal) == true
                    || System.Text.RegularExpressions.Regex.IsMatch(p.Name, @"\bmix(?:es)?\b", System.Text.RegularExpressions.RegexOptions.IgnoreCase),
                _ => true
            }) && (text.Length == 0 || comparison.IndexOf(p.Name, text, options) >= 0 || comparison.IndexOf(p.OwnerName ?? "", text, options) >= 0));
        return playlistCollection.Sort switch
        {
            "Alphabetical" => playlists.OrderBy(p => p.Name, StringComparer.CurrentCultureIgnoreCase),
            "Most songs" => playlists.OrderByDescending(p => p.Tracks.Count),
            _ => playlists.OrderBy(p => playlistCollection.Recent.Contains(PlaylistKey(p))
                ? playlistCollection.Recent.IndexOf(PlaylistKey(p)) : int.MaxValue)
        };
    }
    private bool IsPlaylistOwner(MusicPlaylist playlist) => string.IsNullOrEmpty(playlist.OwnerId) || playlist.OwnerId == Session.User;
    private void SearchPlaylists(ChangeEventArgs args)
    {
        var text = args.Value?.ToString() ?? "";
        if (string.IsNullOrWhiteSpace(playlistSearch) && !string.IsNullOrWhiteSpace(text) && playlistFilter != "Albums") playlistFilter = "All";
        if (playlistFilter == "Albums") albumsShown = AlbumsGrid.Page;
        playlistSearch = text;
        if (playlistFilter == "Albums") ScheduleCatalogueSearch();
    }
    private async Task ClearPlaylistSearch()
    {
        playlistSearch = "";
        ScheduleCatalogueSearch();
        await JS.InvokeVoidAsync("familyhub.focus", "playlist-search");
    }
    private void ClearPlaylistFilters()
    {
        playlistFilter = "All"; playlistSearch = "";
        pendingFocus = "playlist-filter-all";
    }
    private async Task TogglePlaylistPin(MusicPlaylist playlist)
    {
        var key = PlaylistKey(playlist);
        var unpinned = playlistCollection.Pinned.Remove(key);
        if (!unpinned) playlistCollection.Pinned.Insert(0, key);
        await SavePlaylistCollection();
        await ClosePlaylistOptions();
        await JS.InvokeVoidAsync("FamilyHubNotices.toast", unpinned ? "Playlist unpinned." : "Playlist pinned.");
    }
    private Task SavePlaylistCollection() => JS.InvokeVoidAsync("familyhub.savePlaylistCollection", AppearanceKey, playlistCollection).AsTask();
    private Task RememberPlaylist(MusicPlaylist playlist)
    {
        var key = PlaylistKey(playlist);
        var recent = playlistCollection.Recent;
        if (recent.FirstOrDefault() == key) return Task.CompletedTask;
        recent.Remove(key);
        recent.Insert(0, key);
        const int recentLimit = 12;
        if (recent.Count > recentLimit) recent.RemoveRange(recentLimit, recent.Count - recentLimit);
        return SavePlaylistCollection();
    }
    private Task OpenPlaylistSort() => JS.InvokeVoidAsync("familyhub.showDialog", "playlist-sort-options", "playlist-sort-recent", "playlist-sort").AsTask();
    private async Task SortPlaylists(string order)
    {
        if (playlistFilter == "Albums") playlistCollection.AlbumSort = order; else playlistCollection.Sort = order;
        await SavePlaylistCollection();
        await JS.InvokeVoidAsync("familyhub.closeDialog", "playlist-sort-options", "playlist-sort");
    }
    private Task PlaylistEmptyAction()
    {
        if (Selected is { Tracks.Count: 0 } playlist)
            return playlist.CanEdit ? EditPlaylist(playlist, true) : Navigate("Playlists");
        songSearch = ""; shown = ListPage;
        return Task.CompletedTask;
    }
    private async Task AllPlaylists()
    {
        var previous = selectedId;
        await JS.InvokeVoidAsync("familyhub.beginPlaylistTransition", previous, false);
        var current = CurrentRoute;
        selectedId = ""; playlistTransitionPending = true;
        viewHistory.LeaveDetail(current, CurrentRoute);
        pendingFocus = FilteredPlaylists().Any(p => PlaylistKey(p) == previous) ? "playlist-card-" + previous : "view-title";
    }
    private async Task FindPlaylistRecording(PlaylistTrack entry)
    { query = entry.Artist + " " + entry.Title; await Search(); pendingFocus = "q"; }
    private async Task OpenPlaylist(MusicPlaylist playlist)
    {
        if (editing is not null)
        {
            if (view != "Playlists") await Navigate("Playlists");
            if (!await LeaveEditor(() => OpenPlaylist(playlist))) return;
        }
        await JS.InvokeVoidAsync("familyhub.beginPlaylistTransition", PlaylistKey(playlist), true);
        if (view != "Playlists") await Navigate("Playlists");
        viewHistory.Visit(CurrentRoute, new("Playlists", PlaylistKey(playlist)));
        selectedId = PlaylistKey(playlist); playlistTransitionPending = true;
        playlistLimit = ListPage; songSearch = ""; songSearchOpen = false;
        await RememberPlaylist(playlist);
        pendingFocus = "view-title";
    }

    private Task OpenPlaylistReviewGap(PlaylistReviewGap gap) => Run(async () =>
    {
        MusicPlaylist? FindPlaylist() => Session.Playlists.FirstOrDefault(p => p.Id == gap.PlaylistId
            && (p.OwnerId == gap.OwnerId || p.OwnerId.Length == 0 && gap.OwnerId == Session.User));
        var playlist = FindPlaylist();
        if (playlist is null || playlist.Tracks.ElementAtOrDefault(gap.Index) is not { } current
            || current.Title != gap.Title || current.Artist != gap.Artist)
        {
            await Session.RefreshAsync();
            if (!ServerSettingsOpen) return;
            playlist = FindPlaylist();
        }
        if (playlist is null)
        {
            error = "This playlist is unavailable. Refresh the review and try again.";
            return;
        }

        bool SameSong(PlaylistTrack entry) => entry.Title == gap.Title && entry.Artist == gap.Artist;
        var index = gap.Index >= 0 && gap.Index < playlist.Tracks.Count && SameSong(playlist.Tracks[gap.Index])
            ? gap.Index : -1;
        if (index < 0)
        {
            var matches = Enumerable.Range(0, playlist.Tracks.Count).Where(i => SameSong(playlist.Tracks[i])).Take(2).ToList();
            if (matches.Count == 1) index = matches[0];
        }

        await OpenPlaylist(playlist);
        if (index >= 0 && playlist.CanEdit && gap.CanEdit)
        {
            initialPlaylistReviewIndex = index;
            pendingFocus = "playlist-transfer-progress";
        }
        else
        {
            songSearch = gap.Title;
            songSearchOpen = true;
            pendingFocus = "view-title";
        }
    });
    // Long lists render 50 songs at a time; phones slow down when every row is on the page.
    private const int ListPage = 50;
    private int shown = ListPage;
    private string shownKey = "";
    private int Shown(string key)
    {
        if (key != shownKey) { shownKey = key; shown = ListPage; }
        return shown;
    }
    private void AdvancePage((string Key, int Count) page, int total)
    {
        if (page == (shownKey, shown)) shown = Math.Min(total, shown + ListPage);
    }
    private static string PlaylistKey(MusicPlaylist playlist) => playlist.OwnerId + ":" + playlist.Id;
    private MusicPlaylist? Selected => Session.Playlists.FirstOrDefault(p => PlaylistKey(p) == selectedId);
    private void PlaylistEntryMoved((int Position, string FocusId) entry)
    {
        shown = Math.Max(shown, entry.Position + 1);
        pendingFocus = entry.FocusId;
    }
    // Adds a playlist's songs to its queue as the server prepares them, for as long as that list is playing. With startAt the
    // list starts with the first song that is ready, unless the listener has chosen something else by then.
    private async Task FollowPlaylistPreparation(MusicPlaylist playlist, List<int> positions, List<MusicTrack> initial,
        MusicPlayer.PlayingList list, string identity, long? startAt = null, long? startRequest = null)
    {
        var revision = Player.UserPlaybackRevision;
        var api = Session.Api!;
        var owner = string.IsNullOrEmpty(playlist.OwnerId) ? "" : "&owner_id=" + Uri.EscapeDataString(playlist.OwnerId);
        var path = "/api/playlists/" + Uri.EscapeDataString(playlist.Id) + "/prepare?follow=1" + owner;
        var queued = initial.Select(t => t.Id).ToHashSet();
        var originalEntries = positions.Count == playlist.Tracks.Count ? null
            : positions.Select(i => PlaylistSongs.EntryKey(playlist.Tracks[i])).ToHashSet();
        bool Current() => !musicDisposed && identity == AppearanceKey && Session.Connected
            && !Player.FollowingHost && !Player.RemoteActive
            && (startAt is null ? ReferenceEquals(list, Player.QueueIdentity)
                : Player.UserPlaybackRevision == revision && playbackNoticeVersion == startRequest);
        try
        {
            using var timeout = new CancellationTokenSource();
            while (Current())
            {
                timeout.CancelAfter(TimeSpan.FromSeconds(20));
                var status = await api.RequestJsonAsync<System.Text.Json.JsonElement>(HttpMethod.Get, path,
                    cancellationToken: timeout.Token, background: true);
                if (!Current()) return;
                await Session.RefreshCatalogueAsync(timeout.Token);
                if (!Current()) return;
                var updated = Session.FindPlaylist(playlist.OwnerId, playlist.Id);
                if (updated is null) return;
                var active = PlaylistSongs.PreparationActive(status);
                var ready = PlaylistSongs.NewlyPrepared(updated, Session.Resolve, originalEntries, queued, active);
                if (startAt is { } requestedAt)
                {
                    var available = ready.ToList();
                    if (available.Count > 0)
                    {
                        await Player.PlayAsync(available[0], available, source: "playlist:" + playlist.Id, requestedAt: requestedAt, list: list);
                        startAt = null;
                        if (albumWaiting == startRequest) { albumWaiting = null; await InvokeAsync(StateHasChanged); }
                        if (!Current()) return;
                    }
                    else if (!active)
                        Session.SetMessage("No album songs could start. Retry playing the album or check its playlist for recording choices.", "warning");
                }
                else
                {
                    var appended = false;
                    foreach (var track in ready)
                    {
                        Player.AddToQueue(track, manual: false);
                        appended = true;
                    }
                    if (appended) _ = ContinuePreparedQueue(Player.UserPlaybackRevision);
                }
                if (!active)
                {
                    if (startRequest is not null && startAt is null && positions.Any(i => updated.Tracks.ElementAtOrDefault(i) is { } entry && Session.Resolve(entry) is null))
                        Session.SetMessage("Some album songs are still missing. Play the album again to retry, or open its playlist to choose recordings.", "warning");
                    return;
                }
                timeout.CancelAfter(Timeout.InfiniteTimeSpan);
                await Task.Delay(TimeSpan.FromSeconds(3));
            }
        }
        catch (Exception ex) when (ex is HttpRequestException or FamilyHubApiException or IOException or OperationCanceledException or System.Text.Json.JsonException or InvalidOperationException)
        {
            if (Current()) Session.SetMessage(startRequest is null
                ? "Playlist progress could not load. Play the playlist again to check for more songs."
                : "Album progress could not load. Play the album again to check for more songs.", "warning");
        }
        finally
        {
            list.GoesOn = true;
            if (!musicDisposed) _ = TopUpQueue();
            if (startRequest is not null && albumWaiting == startRequest)
            {
                albumWaiting = null;
                if (!musicDisposed) await InvokeAsync(StateHasChanged);
            }
        }
    }
    private async Task ContinuePreparedQueue(long revision)
    {
        try { await Player.ContinueQueueAsync(revision); }
        catch (Exception) { if (!musicDisposed && Player.UserPlaybackRevision == revision) Session.SetMessage("The next song could not start. Choose a song from the queue.", "error"); }
    }
    private Task OpenPlaylistOptions() => JS.InvokeVoidAsync("familyhub.showDialog", "playlist-options", "queue-playlist", "playlist-menu-toggle").AsTask();
    private Task ClosePlaylistOptions() => JS.InvokeVoidAsync("familyhub.closeDialog", "playlist-options", "playlist-menu-toggle").AsTask();
    private async Task DeleteFromMenu() { await ClosePlaylistOptions(); OpenDeletePlaylist(); }
}
