using System.Text.Json;
using FamilyHub.App.Services;
using FamilyHub.Client.Core;
using Microsoft.AspNetCore.Components.Web;
using Microsoft.JSInterop;
using Microsoft.Maui.ApplicationModel;
using Microsoft.Maui.ApplicationModel.DataTransfer;

namespace FamilyHub.App.Components;

// The right-hand side of the editor: the library, an online search, a pasted link or files from this device.
public partial class PlaylistEditor
{
    private string source = "library", query = "", link = "", autoName = "";
    private UploadSongs? uploader;

    private void ChooseSource(string id)
    {
        if (source == id || Working) return;
        CancelSearch();
        source = id;
        if (id == "import") _ = OfferClipboardLink();
        if (id == "online" && query.Trim().Length >= 2) _ = Search(query.Trim(), 0);
    }

    // Library and online search

    private CancellationTokenSource? searchCancellation;
    private List<MusicTrack> found = [];
    private string foundQuery = "";
    private int? nextOffset;
    private bool searching, searchFailed;
    private (List<MusicTrack> Library, string Query)? libraryKey;
    private List<MusicTrack> libraryMatches = [];

    private string SearchLabel => L[source == "library" ? "Search your library" : "Search online"].Value;
    private List<MusicTrack> Choices => source == "online" ? found : LibraryMatches;
    private List<MusicTrack> LibraryMatches
    {
        get
        {
            var key = (Session.Library, Query: query.Trim());
            if (libraryKey is { } cached && cached == key) return libraryMatches;
            libraryKey = key;
            var words = key.Query.Split(' ', StringSplitOptions.RemoveEmptyEntries);
            return libraryMatches = words.Length == 0 ? key.Library : [.. key.Library.Where(song => words.All(word => Matches(song, word)))];
        }
    }
    private string? EmptyMessage => source == "online"
        ? searching ? null : searchFailed ? "The search could not finish. Try again." : foundQuery.Length == 0 ? "Type a song or an artist." : "No songs found."
        : Session.Library.Count == 0 ? "No saved songs." : "No saved songs match this search.";
    private string SearchStatus => source != "online" ? "" : searching ? L["Searching"].Value
        : foundQuery.Length > 0 ? L["{0} search results", found.Count].Value : "";

    private async Task QueryChanged()
    {
        if (source != "online") return;
        CancelSearch();
        if (query.Trim().Length < 2) { found = []; foundQuery = ""; nextOffset = null; return; }
        var wait = (searchCancellation = new()).Token;
        try { await Task.Delay(450, wait); }
        catch (OperationCanceledException) { return; }
        await Search(query.Trim(), 0);
    }

    private async Task SearchKey(KeyboardEventArgs key)
    {
        if (key.Key != "Enter") return;
        // Hides a phone's keyboard.
        await JS.InvokeVoidAsync("familyhub.focus", "pe-add-title");
        if (source == "online" && query.Trim().Length > 0) await Search(query.Trim(), 0);
    }

    private async Task SearchMore()
    {
        pendingFocus = "pe-add-title pe-source-online";
        await Search(foundQuery.Length > 0 ? foundQuery : query.Trim(), searchFailed ? 0 : nextOffset ?? 0);
    }

    private void CancelSearch()
    {
        searchCancellation?.Cancel();
        searchCancellation?.Dispose();
        searchCancellation = null;
        searching = false;
    }

    private async Task Search(string text, int offset)
    {
        CancelSearch();
        if (text.Length == 0) return;
        var token = (searchCancellation = new()).Token;
        if (foundQuery != text) { found = []; foundQuery = text; nextOffset = null; }
        searching = true; searchFailed = false;
        StateHasChanged();
        try
        {
            SearchPage page;
            do
            {
                page = await Session.SearchPageAsync(text, offset, token);
                if (token.IsCancellationRequested) return;
                // A new list, so the rows on screen pick up the change.
                var next = found.ToList();
                SearchPage.AppendNew(next, page.Tracks.Where(song => !song.IsDeezerSuggestion));
                found = next;
                nextOffset = page.Complete ? page.NextOffset : null;
                await InvokeAsync(StateHasChanged);
                if (!page.Complete) await Task.Delay(500, token);
            } while (!page.Complete);
        }
        catch (OperationCanceledException) { }
        catch (Exception) when (!token.IsCancellationRequested) { searchFailed = true; }
        finally
        {
            if (!token.IsCancellationRequested && !disposed)
            {
                searching = false;
                await InvokeAsync(StateHasChanged);
            }
        }
    }

    // Links

    private bool findingName;
    private CancellationTokenSource? nameLookup;
    private enum LinkKind { None, Unknown, Playlist, Videos }
    private (LinkKind Kind, string? Site, List<string> Videos) Link
    {
        get
        {
            if (link.Trim().Length == 0) return (LinkKind.None, null, []);
            var (site, videos) = MusicLinks.Read(link);
            return (videos.Count > 0 ? LinkKind.Videos : site is null ? LinkKind.Unknown : LinkKind.Playlist, site, videos);
        }
    }
    private string LinkStatus => Link switch
    {
        { Kind: LinkKind.Unknown } => "This site isn't supported. Use a Spotify, YouTube, SoundCloud or Deezer playlist or album link.",
        { Kind: LinkKind.Videos, Videos.Count: var count } => L[count == 1 ? "{0} video will be added when you save." : "{0} videos will be added when you save.", count].Value,
        { Kind: LinkKind.Playlist } => "Its songs will be added when you save.",
        _ => ""
    };

    private async Task ClearLink()
    {
        link = "";
        var changed = LinkChanged();
        await JS.InvokeVoidAsync("familyhub.focus", "pe-link");
        await changed;
    }

    // A music link already on the clipboard is offered in the empty field; Tab or the paste button takes it.
    // Only the app's own clipboard is read here, so the browser never asks for permission without a tap.
    private string? clipboardLink;
    private string? Suggested => link.Length == 0 && clipboardLink is { } copied ? copied : null;

    private async Task OfferClipboardLink()
    {
        string? value = null;
        try { value = await MainThread.InvokeOnMainThreadAsync(Clipboard.Default.GetTextAsync); }
        catch (Exception exception) when (exception is not OperationCanceledException) { } // A suggestion only: any failure leaves the field as it is.
        value = value?.Trim();
        var (site, videos) = string.IsNullOrEmpty(value) || value.Length > 2000 ? (null, []) : MusicLinks.Read(value);
        var offer = site is not null || videos.Count > 0 ? value : null;
        if (offer == clipboardLink) return;
        clipboardLink = offer;
        StateHasChanged();
    }

    private async Task PasteLink()
    {
        var value = await JS.InvokeAsync<string?>("familyhub.clipboardText");
        if (value is null)
        {
            try { value = await MainThread.InvokeOnMainThreadAsync(Clipboard.Default.GetTextAsync); }
            catch (Exception exception) when (exception is InvalidOperationException or NotSupportedException or PermissionException) { }
        }
        await JS.InvokeVoidAsync("familyhub.focus", "pe-link");
        value = value?.Trim();
        if (string.IsNullOrEmpty(value)) { problem = "Copy a link first, then paste it here."; return; }
        link = value.Length > 20000 ? value[..20000] : value;
        await LinkChanged();
    }

    // A pasted playlist link fills in the name; a name someone typed is kept.
    private async Task LinkChanged()
    {
        problem = null;
        nameLookup?.Cancel(); nameLookup = null; findingName = false;
        if (name.Length > 0 && name == autoName) name = "";
        autoName = "";
        if (Link.Kind != LinkKind.Playlist || name.Trim().Length > 0 || Session.Api is not { } api) return;
        var lookup = nameLookup = new();
        findingName = true;
        try
        {
            await Task.Delay(300, lookup.Token);
            var answer = await api.RequestJsonAsync<JsonElement>(HttpMethod.Get, "/api/playlists/link-name?url=" + Uri.EscapeDataString(link.Trim()), cancellationToken: lookup.Token);
            if (lookup.IsCancellationRequested) return;
            if (answer.TryGetProperty("name", out var value) && value.GetString() is { Length: > 0 } resolved && name.Length == 0) name = autoName = resolved;
        }
        catch (Exception exception) when (exception is not OutOfMemoryException) { }
        finally { if (nameLookup == lookup && !disposed) { findingName = false; StateHasChanged(); } }
    }
}
