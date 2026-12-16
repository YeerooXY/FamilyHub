using System.Text.Json;
using FamilyHub.App.Services;
using FamilyHub.Client.Core;
using Microsoft.JSInterop;

namespace FamilyHub.App.Components;

public partial class PlaylistEditor
{
    private bool saving;
    private bool Working => saving || uploader?.Busy == true;
    private bool CanSave => !Working && Link.Kind != LinkKind.Unknown && Session.Connected;

    private async Task Save()
    {
        if (!CanSave)
        {
            if (Link.Kind == LinkKind.Unknown) { source = "import"; tab = "add"; pendingFocus = "pe-link"; }
            else if (!Session.Connected) error = "Reconnect to save this playlist.";
            return;
        }
        var pasted = Link;
        saving = true; error = problem = null;
        MusicPlaylist? fresh = null;
        try
        {
            MusicPlaylist playlist;
            if (target is { } existing)
            {
                playlist = Current(existing) ?? throw new InvalidOperationException("This playlist is no longer available.");
                if (playlist.Revision != existing.Revision) Follow(playlist);
            }
            else playlist = fresh = await Session.CreatePlaylistAsync(WantedName);
            playlist = await SaveChanges(playlist);
            if (pasted.Kind == LinkKind.Videos)
                await Session.Api!.RequestJsonAsync<JsonElement>(HttpMethod.Post, "/api/library/additions",
                    new { urls = pasted.Videos, playlist = new { id = playlist.Id, owner_id = playlist.OwnerId } });
            else if (pasted.Kind == LinkKind.Playlist)
                await Session.Api!.RequestJsonAsync<JsonElement>(HttpMethod.Post, "/api/playlists/" + playlist.Id + "/import",
                    new { provider = "auto", url = link.Trim(), revision = playlist.Revision, append = playlist.Tracks.Count > 0, download,
                        owner_id = playlist.OwnerId, name = fresh is not null && name.Trim().Length > 0 ? name.Trim() : null });
            link = autoName = "";
            fresh = null;
            Show(playlist);
            var uploading = false;
            if (uploader is { SelectedCount: > 0 } files)
            {
                if (!await Upload(files, playlist)) return;
                uploading = files.HandedOff;
            }
            await Saved.InvokeAsync(Current(playlist) ?? playlist);
            await JS.InvokeVoidAsync("FamilyHubNotices.toast", L[uploading ? "Uploading songs. You can keep using the app."
                : pasted.Kind == LinkKind.Playlist ? "Playlist import started." : "Playlist saved."].Value);
        }
        catch (Exception exception) when (exception is not OperationCanceledException)
        {
            error = NoticeText.Error(exception, "The playlist could not be saved. Try again.");
            if (fresh is not null) await UndoNew(fresh);
            else if (target is { } before && Current(before) is { } now && now.Revision != before.Revision) Follow(now);
        }
        finally { saving = false; }
    }

    private string WantedName => name.Trim().Length > 0 ? name.Trim()
        : uploader?.FolderName is { Length: > 0 } folder ? folder : L["New playlist"].Value;

    private async Task<MusicPlaylist> SaveChanges(MusicPlaylist playlist)
    {
        var details = new Dictionary<string, object>();
        if (name.Trim().Length > 0 && name.Trim() != playlist.Name) details["name"] = name.Trim();
        if (description != playlist.Description) details["description"] = description;
        if (cover is not null) details["cover_image"] = cover;
        if (shared != playlist.Shared && (target is null || playlist.CanManageAuthors)) details["shared"] = shared;
        var edit = new Dictionary<string, object>();
        if (details.Count > 0) edit["details"] = details;
        if (draft.Changed) edit["tracks"] = draft.ToTracks();
        if (edit.Count == 0) return playlist;
        await Session.EditPlaylistAsync(playlist, edit);
        return Current(playlist) ?? playlist;
    }

    // Another device changed the playlist: keep both sets of changes.
    private void Follow(MusicPlaylist playlist)
    {
        var before = target!;
        draft.Rebase(playlist);
        if (name == before.Name) name = playlist.Name;
        if (description == before.Description) description = playlist.Description;
        if (shared == before.Shared) shared = playlist.Shared;
        target = playlist;
        visibleKey = null;
    }

    // Songs upload here, where their progress and problems show. False keeps the editor open.
    private async Task<bool> Upload(UploadSongs files, MusicPlaylist playlist)
    {
        source = "import"; tab = "add";
        await files.UploadTo(playlist);
        if (Current(playlist) is { } now) Show(now);
        // An upload the app runs in the background lets the editor close at once.
        if (files.HandedOff) return true;
        if (!files.Finished) pendingFocus = "pe-save";
        return files.Finished;
    }

    // A failed save must not leave an empty playlist behind, or every retry adds another one.
    private async Task UndoNew(MusicPlaylist fresh)
    {
        try { await Session.DeletePlaylistAsync(Current(fresh) ?? fresh); }
        catch (Exception)
        {
            var now = Current(fresh) ?? fresh;
            target = now;
            draft.Rebase(now);
            visibleKey = null;
            problem = L["A playlist named {0} was created. You can finish it here.", fresh.Name].Value;
        }
    }

    private MusicPlaylist? Current(MusicPlaylist playlist) => Session.Playlists.FirstOrDefault(p => KeyOf(p) == KeyOf(playlist));
}
