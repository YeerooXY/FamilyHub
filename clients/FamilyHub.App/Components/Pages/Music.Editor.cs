using FamilyHub.App.Services;
using FamilyHub.Client.Core;
using Microsoft.AspNetCore.Components;
using Microsoft.JSInterop;

namespace FamilyHub.App.Components.Pages;

public partial class Music
{
    // The playlist editor covers the Playlists view. Opening another view keeps the draft, so coming back shows it again.
    private sealed record EditorTarget(MusicPlaylist? Playlist, bool Adding, string Profile, string Name = "", List<MusicTrack>? Songs = null, string Link = "");
    private EditorTarget? editing;
    private PlaylistEditor? playlistEditor;
    private bool EditorOpen => editing is { } target && target.Profile == AppearanceKey;

    private async Task NewPlaylist()
    {
        await Navigate("Playlists");
        if (view == "Playlists" && editing is null) OpenEditor(null, true);
    }

    private async Task EditPlaylist(MusicPlaylist playlist, bool adding)
    {
        if (!playlist.CanEdit) return;
        await JS.InvokeVoidAsync("familyhub.closeDialog", "playlist-options", "playlist-menu-toggle");
        OpenEditor(playlist, adding);
    }

    private void OpenEditor(MusicPlaylist? playlist, bool adding)
    {
        editing = new(playlist, adding, AppearanceKey);
        error = null;
        pendingFocus = "view-title";
    }

    /// <summary>True when the editor is closed. Unsaved changes ask first, and Discard then runs <paramref name="next"/>.</summary>
    private async Task<bool> LeaveEditor(Func<Task> next)
    {
        if (EditorOpen && playlistEditor is { Dirty: true } editor)
        {
            await editor.ConfirmDiscard(next);
            return false;
        }
        CloseEditor();
        return true;
    }

    private void CloseEditor()
    {
        if (editing?.Playlist is { } playlist)
        {
            selectedId = PlaylistKey(playlist);
            pendingFocus = Selected is null ? "view-title" : "playlist-menu-toggle";
        }
        else if (editing is not null) pendingFocus = "create-playlist";
        editing = null;
    }

    private async Task EditorLeft(Func<Task>? next)
    {
        CloseEditor();
        if (next is not null) await next();
    }

    private async Task PlaylistEdited(MusicPlaylist playlist)
    {
        var created = editing?.Playlist is null;
        editing = null;
        if (created && view == "Playlists") viewHistory.Visit(CurrentRoute, new("Playlists", PlaylistKey(playlist)));
        selectedId = PlaylistKey(playlist);
        playlistLimit = ListPage; songSearch = ""; songSort = "Custom order"; songSearchOpen = false;
        pendingFocus = "view-title";
        await RememberPlaylist(playlist);
    }
}
