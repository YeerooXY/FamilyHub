using FamilyHub.App.Services;
using FamilyHub.Client.Core;
using Microsoft.JSInterop;

namespace FamilyHub.App.Components.Pages;

public partial class Music
{
    private string? selectedArtist;
    private ArtistSongs? artistSongs;
    private bool artistLoading, artistFailed;
    private CancellationTokenSource? artistLookup;
    private Func<string, Task>? artistOpener;
    private Func<string, Task> ArtistOpener => artistOpener ??= OpenArtist;

    private async Task OpenArtist(string artist)
    {
        artist = ArtistNames.First(artist);
        if (artist.Length == 0 || view == "Artist" && selectedArtist == artist) return;
        await JS.InvokeVoidAsync("familyhub.closeDialogs");
        if (view == "Artist") viewHistory.Visit(CurrentRoute, new("Artist", Artist: artist));
        ShowArtist(artist);
        playerToolsOpen = playerExpanded = lyricsOpen = lyricsReopenSheet = false;
        await Navigate("Artist");
        await LoadArtist();
    }

    private void ShowArtist(string artist)
    {
        CancelArtistLookup();
        selectedArtist = artist;
        artistSongs = null;
        artistFailed = false;
    }

    private async Task LoadArtist()
    {
        if (!Session.Connected || artistLoading || view != "Artist" || selectedArtist is not { } artist) return;
        var lookup = artistLookup = new();
        var identity = AppearanceKey;
        artistLoading = true; artistFailed = false;
        await InvokeAsync(StateHasChanged);
        try
        {
            var found = await Session.ArtistSongsAsync(artist, lookup.Token);
            if (!lookup.IsCancellationRequested && identity == AppearanceKey) artistSongs = found;
        }
        catch (Exception) { if (!lookup.IsCancellationRequested && identity == AppearanceKey) artistFailed = true; }
        finally
        {
            if (!lookup.IsCancellationRequested)
            {
                CancelArtistLookup();
                await InvokeAsync(StateHasChanged);
            }
        }
    }

    private void CancelArtistLookup()
    {
        artistLookup?.Cancel(); artistLookup?.Dispose(); artistLookup = null;
        artistLoading = false;
    }

    private Task PlayArtist((List<MusicTrack> Songs, bool Shuffle) play) => Player.FollowingHost || Player.RemoteActive ? Task.CompletedTask
        : PlayPlaylist(play.Shuffle ? play.Songs.OrderBy(_ => Random.Shared.Next()).ToList() : play.Songs, "library");

    private async Task MakeArtistPlaylist(List<MusicTrack> songs)
    {
        await NewPlaylist();
        if (editing is { Playlist: null } target) editing = target with { Name = selectedArtist ?? "", Songs = songs };
    }
}
