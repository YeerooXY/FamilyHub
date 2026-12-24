using FamilyHub.App.Services;
using FamilyHub.Client.Core;
using Microsoft.AspNetCore.Components;
using Microsoft.JSInterop;

namespace FamilyHub.App.Components.Pages;

public partial class Music
{
    private string query = "";
    private bool searching, searchFailed, searchUnavailable, retryingSearch;
    private string searchStatus = "";
    private CancellationTokenSource? searchCancellation;
    private bool searchIncomplete, resumeSearch;
    private int searchVersion;
    private int? nextSearchOffset;
    private bool loadingMore, moreSearchFailed, hadSearchMore;
    private (string View, int Version, int? Offset, bool Searching, bool LoadingMore, bool MoreFailed)? searchObserverKey;
    private List<MusicTrack> searchResults = [];
    private async Task ClearSearch() { query = ""; CancelSearch(); ClearPlaylists(); searchResults = []; await JS.InvokeVoidAsync("familyhub.focus", "q"); }
    private (List<MusicTrack> Library, string Query)? cachedSearchSeedKey;
    private List<MusicTrack> cachedSearchSeed = [];

    private List<MusicTrack> LocalSearchSeed(string searchQuery)
    {
        var key = (Library: Session.Library, Query: searchQuery);
        if (cachedSearchSeedKey is { } previous && previous == key) return cachedSearchSeed;
        var words = searchQuery.Split(' ', StringSplitOptions.RemoveEmptyEntries);
        cachedSearchSeed = key.Library.Where(track =>
        {
            var text = track.Title + " " + track.Channel;
            return words.All(word => text.Contains(word, StringComparison.OrdinalIgnoreCase));
        }).Take(8).ToList();
        cachedSearchSeedKey = key;
        return cachedSearchSeed;
    }
    private void CancelSearch()
    {
        searchVersion++; searchCancellation?.Cancel(); searchCancellation?.Dispose();
        searchCancellation = null; searching = false; searchStatus = ""; loadingMore = false; nextSearchOffset = null; moreSearchFailed = false; searchFailed = false;
        searchIncomplete = resumeSearch = false;
    }
    private void PauseSearch()
    {
        var (status, offset, failed) = (searchStatus, nextSearchOffset, moreSearchFailed);
        var resume = resumeSearch || searchIncomplete;
        CancelSearch();
        (searchStatus, nextSearchOffset, moreSearchFailed) = (status, offset, failed);
        resumeSearch = resume;
    }
    private void ResumeSearch()
    {
        if (resumeSearch)
        {
            resumeSearch = false;
            searchCancellation = new();
            _ = SearchResults(searchVersion, searchCancellation.Token, resume: true);
        }
        if (nextSearchOffset is not null) searchCancellation ??= new();
    }
    private async Task SearchInput(ChangeEventArgs args)
    {
        query = args.Value?.ToString() ?? "";
        CancelSearch();
        if (query.Trim() != onlineQuery) ClearPlaylists();
        if (query.Trim().Length < 2) { searchResults = []; return; }
        var cancellation = searchCancellation = new CancellationTokenSource();
        var version = searchVersion;
        var token = cancellation.Token;
        try { await Task.Delay(450, token); await SearchResults(version, token); }
        catch (OperationCanceledException) { }
    }
    private async Task Search()
    {
        CancelSearch();
        if (string.IsNullOrWhiteSpace(query)) { await JS.InvokeVoidAsync("familyhub.focus", "q"); return; }
        searchCancellation = new CancellationTokenSource();
        FindPlaylists(query.Trim());
        await SearchResults(searchVersion, searchCancellation.Token, submitted: true);
    }
    private async Task RetrySongSearch()
    {
        if (retryingSearch || searchCancellation is null) return;
        retryingSearch = true;
        try { await SearchResults(searchVersion, searchCancellation.Token); }
        finally { retryingSearch = false; }
    }
    private async Task SearchResults(int version, CancellationToken cancellationToken, bool submitted = false, bool resume = false)
    {
        if (version != searchVersion || cancellationToken.IsCancellationRequested || !submitted && !resume && navigationDelay is not null) return;
        if (submitted) navigationDelay?.Cancel();
        RememberView("Search"); error = null; playbackRetry = null;
        var searchQuery = query.Trim();
        matchQuery = searchQuery;
        if (!resume) searchResults = [.. LocalSearchSeed(searchQuery)];
        searchIncomplete = true;
        searching = searchResults.Count == 0; searchStatus = "Searching";
        if (!resume) await InvokeAsync(StateHasChanged);
        if (submitted) await JS.InvokeVoidAsync("familyhub.searchSubmitted");
        try
        {
            SearchPage results;
            var background = false;
            do
            {
                results = await Session.SearchPageAsync(searchQuery, 0, cancellationToken, background);
                background = true;
                if (version != searchVersion || cancellationToken.IsCancellationRequested) return;
                SearchPage.AppendNew(searchResults, results.Tracks);
                searching = searchResults.Count == 0 && !results.Complete;
                nextSearchOffset = results.Complete ? results.NextOffset : null;
                searchStatus = results.Complete ? L["{0} search results", searchResults.Count].Value : L["{0} results. Searching for more songs", searchResults.Count].Value;
                await InvokeAsync(StateHasChanged);
                if (!results.Complete) await Task.Delay(500, cancellationToken);
            } while (!results.Complete);
            searchFailed = searchUnavailable = false;
        }
        catch (OperationCanceledException) { }
        catch (Exception exception)
        {
            if (version == searchVersion)
            {
                error = NoticeText.Error(exception, "Search could not finish.");
                searchFailed = true;
                searchUnavailable = !Session.Connected || exception is HttpRequestException or FamilyHubApiException { StatusCode: >= 500 };
            }
        }
        finally { if (version == searchVersion) searching = searchIncomplete = false; }
    }
    [JSInvokable] public Task LoadMoreSearchInBackground(int version) => LoadMoreSearch(version, background: true);
    private async Task LoadMoreSearch(int version, bool background = false)
    {
        if (version != searchVersion || view != "Search" || searching || loadingMore || nextSearchOffset is not { } offset || searchCancellation is null) return;
        loadingMore = true; moreSearchFailed = false; error = null;
        var token = searchCancellation.Token;
        await InvokeAsync(StateHasChanged);
        try
        {
            var page = await Session.SearchPageAsync(query.Trim(), offset, token, background);
            if (version != searchVersion || token.IsCancellationRequested) return;
            SearchPage.AppendNew(searchResults, page.Tracks);
            nextSearchOffset = page.NextOffset > offset ? page.NextOffset : null;
        }
        catch (OperationCanceledException) { }
        catch (Exception ex) { if (version == searchVersion) { error = NoticeText.Error(ex, "More songs could not load. Try again."); moreSearchFailed = true; } }
        finally { if (version == searchVersion) { loadingMore = false; await InvokeAsync(StateHasChanged); } }
    }
    private string matchQuery = "";
    // The artist mix is a shuffle of that artist's own songs in the library.
    // It starts with the artist's library songs at once; their other releases join the end of the queue when the server answers.
    private async Task PlayArtistMix(ArtistMatch artist)
    {
        if (Player.FollowingHost || Player.RemoteActive) return;
        var mix = artist.Tracks.OrderBy(_ => Random.Shared.Next()).ToList();
        var list = new MusicPlayer.PlayingList { GoesOn = false };
        await PlayPlaylist(mix, "artist_mix", list: list);
        _ = AddArtistReleases(artist, mix, list);
    }

    private async Task AddArtistReleases(ArtistMatch artist, List<MusicTrack> mix, MusicPlayer.PlayingList list)
    {
        var identity = AppearanceKey;
        try
        {
            if (!Session.Connected) return;
            var found = await Session.ArtistSongsAsync(artist.Name);
            var known = mix.Select(Similarity.SongKey).ToHashSet();
            var mixIds = mix.Select(t => t.Id).ToHashSet();
            if (identity != AppearanceKey || Player.FollowingHost || Player.RemoteActive || !ReferenceEquals(list, Player.QueueIdentity)) return;
            foreach (var track in found.Tracks.OrderBy(_ => Random.Shared.Next()))
                if (!mixIds.Contains(track.Id) && known.Add(Similarity.SongKey(track)) && !Player.Queue.Any(t => t.Id == track.Id))
                    Player.AddToQueue(track, manual: false);
        }
        catch (Exception error) when (error is HttpRequestException or FamilyHubApiException or OperationCanceledException or System.Text.Json.JsonException) { }
        finally { list.GoesOn = true; if (!musicDisposed) _ = TopUpQueue(); }
    }
    private Task PlayAlbumMatch(AlbumMatch album) => Player.FollowingHost || Player.RemoteActive ? Task.CompletedTask
        : PlayPlaylist(album.Tracks, "library");
    private Task PlaySearchResult(MusicTrack track)
    {
        return RunPlaybackAt(requestedAt =>
        {
            var playing = Player.PlayAsync(track, Session.AutoplayQueue(track), source: "search", requestedAt: requestedAt, list: new() { GoesOn = false });
            // The similar-songs lookup runs while the first song loads.
            var seeds = new RadioSeeds();
            seeds.Add([track]);
            KeepRadioGoing(seeds);
            return playing;
        });
    }
    private async Task UpdateSearchObserver()
    {
        ValueTask<bool> RenderJs(string identifier, params object?[] args) => PlaybackInterop.TryInvokeVoidAsync(JS, identifier, args);
        if (hadSearchMore && nextSearchOffset is null && view == "Search") await RenderJs("familyhub.restoreFocus", "search-more", "results");
        hadSearchMore = nextSearchOffset is not null;
        var observerKey = (view, searchVersion, nextSearchOffset, searching, loadingMore, moreSearchFailed);
        if (searchObserverKey is not { } previous || previous != observerKey)
        {
            if (await RenderJs("familyhub.observeSearch", view == "Search" && nextSearchOffset is not null && !searching && !loadingMore && !moreSearchFailed ? resizeReference : null, searchVersion)) searchObserverKey = observerKey;
        }
    }
}
