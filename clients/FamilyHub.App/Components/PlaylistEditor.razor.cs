using FamilyHub.App.Services;
using FamilyHub.Client.Core;
using Microsoft.AspNetCore.Components;
using Microsoft.AspNetCore.Components.Forms;
using Microsoft.AspNetCore.Components.Web;
using Microsoft.JSInterop;

namespace FamilyHub.App.Components;

public partial class PlaylistEditor
{
    /// <summary>The playlist being edited, or null for a new one.</summary>
    [Parameter] public MusicPlaylist? Playlist { get; set; }
    /// <summary>Opens on the Add songs tab; phones show one tab at a time.</summary>
    [Parameter] public bool Adding { get; set; }
    /// <summary>What a new playlist starts with.</summary>
    [Parameter] public string Name { get; set; } = "";
    [Parameter] public List<MusicTrack>? Songs { get; set; }
    [Parameter] public string StartLink { get; set; } = "";
    [Parameter] public EventCallback<MusicPlaylist> Saved { get; set; }
    /// <summary>Raised when the person leaves; the argument continues whatever they were going to do.</summary>
    [Parameter] public EventCallback<Func<Task>?> Left { get; set; }

    private static readonly (string Id, string Label)[] Sources = [("library", "Library"), ("online", "Search online"), ("import", "Link or files")];
    private const int DescriptionTarget = 300;
    private readonly PlaylistDraft draft = new();
    private MusicPlaylist? target;
    private string name = "", description = "", tab = "songs", find = "";
    private bool writing, describing, shared = true, download = true;
    private string? cover, coverError, error, problem, pendingFocus;
    private DotNetObjectReference<PlaylistEditor>? self;
    private Func<Task>? leaving;
    private bool disposed;

    private static string Aria(bool value) => value ? "true" : "false";
    private static string KeyOf(MusicPlaylist playlist) => playlist.OwnerId + ":" + playlist.Id;
    private int DescriptionLimit => Math.Max(DescriptionTarget, target?.Description.Length ?? 0);
    private bool CanReorder => find.Trim().Length == 0;
    private string NamePlaceholder => Link.Kind == LinkKind.Playlist
        ? L[findingName ? "Finding the name on {0}..." : "Name from {0}", MusicProviders.SiteName(Link.Site!)].Value
        : uploader?.FolderName is { Length: > 0 } folder ? folder : L["My playlist"].Value;

    public bool Dirty => saving || draft.Changed || cover is not null || link.Trim().Length > 0 || uploader is { SelectedCount: > 0 } or { HoldsUpload: true }
        || name.Trim() != (target?.Name ?? "") || description != (target?.Description ?? "") || target is not null && shared != target.Shared;

    protected override void OnInitialized()
    {
        Show(Playlist);
        tab = Adding || Playlist is null ? "add" : "songs";
        writing = Playlist is null;
        if (Playlist is null) { name = Name; foreach (var song in Songs ?? []) draft.Add(song); if (Songs is { Count: > 0 }) tab = "songs"; if (StartLink.Length > 0) (link, source) = (StartLink, "import"); }
        Session.Changed += SessionChanged;
    }

    private void Show(MusicPlaylist? playlist)
    {
        target = playlist;
        draft.Load(playlist);
        name = playlist?.Name ?? "";
        description = playlist?.Description ?? "";
        shared = playlist?.Shared ?? true;
        cover = null; folderCover = false;
        visibleKey = null;
    }

    private void SessionChanged() { if (!disposed) _ = InvokeAsync(StateHasChanged); }

    protected override async Task OnAfterRenderAsync(bool firstRender)
    {
        if (firstRender)
        {
            self = DotNetObjectReference.Create(this);
            await JS.InvokeVoidAsync("familyhub.bindImagePaste", "playlist-editor", self);
            await JS.InvokeVoidAsync("familyhub.bindSongOrder", "pe-rows", self);
            if (source == "import") await OfferClipboardLink();
        }
        if (pendingFocus is { } ids)
        {
            pendingFocus = null;
            await JS.InvokeVoidAsync("familyhub.focusVisible", ids.Split(' ').Cast<object>().ToArray());
        }
    }

    // Name and description

    private void StartWriting(string focus) { writing = describing = true; pendingFocus = focus; }
    private void FinishWriting() { writing = describing = false; pendingFocus = "pe-write"; }
    private void NameKey(KeyboardEventArgs key) { if (key.Key == "Enter" && name.Trim().Length > 0) FinishWriting(); }

    // Songs already in the playlist

    private (PlaylistDraft.Row[] Rows, string Find)? visibleKey;
    private List<PlaylistDraft.Row> visible = [];
    private Dictionary<string, int> positions = [];
    private List<PlaylistDraft.Row> VisibleSongs
    {
        get
        {
            var text = find.Trim();
            var rows = draft.Rows;
            if (visibleKey is { } key && key.Find == text && key.Rows.SequenceEqual(rows)) return visible;
            visibleKey = ([.. rows], text);
            positions = rows.Select((row, i) => (row.Key, i)).ToDictionary(item => item.Key, item => item.i);
            visible = text.Length == 0 ? [.. rows] : [.. rows.Where(row => Matches(SongOf(row), text))];
            return visible;
        }
    }
    private int PositionOf(PlaylistDraft.Row row) => positions.GetValueOrDefault(row.Key);
    private MusicTrack SongOf(PlaylistDraft.Row row) => row.Song
        ?? Session.Resolve(row.Entry!) ?? PlaylistSongs.CatalogueTrack(row.Entry!);

    private static bool Matches(MusicTrack song, string text) => System.Globalization.CultureInfo.CurrentCulture.CompareInfo.IndexOf(
        song.Title + " " + song.Channel, text, System.Globalization.CompareOptions.IgnoreCase | System.Globalization.CompareOptions.IgnoreNonSpace) >= 0;

    private void Remove(PlaylistDraft.Row row)
    {
        var shown = VisibleSongs;
        var at = shown.FindIndex(item => item.Key == row.Key);
        var next = at + 1 < shown.Count ? shown[at + 1] : at > 0 ? shown[at - 1] : null;
        draft.Remove(row.Key);
        pendingFocus = next is null ? "pe-songs-title pe-tab-add" : "pe-remove-" + next.Key;
    }

    /// <summary>A row was dragged, or moved with the arrow keys on its grip.</summary>
    [JSInvokable]
    public void MoveSong(string key, int to)
    {
        if (!CanReorder || !draft.Move(key, to)) return;
        pendingFocus = "pe-grip-" + key;
        StateHasChanged();
    }

    private void Toggle(MusicTrack song)
    {
        if (draft.Contains(song.Id)) draft.RemoveRecording(song.Id);
        else draft.Add(song);
    }

    // Cover

    // Pictures in an uploaded folder become the playlist picture when the playlist has none of its own
    // (owner, 16 Dec 2026: several pictures share it as a split thumbnail). A picture chosen by hand always wins.
    private bool folderCover;
    private IReadOnlyList<LocalAudioImage>? coverSource;
    private async Task UploaderChanged()
    {
        StateHasChanged();
        if (uploader?.Images is not { } images || ReferenceEquals(images, coverSource)) return;
        coverSource = images;
        if (images.Count == 0) { if (folderCover) { cover = null; folderCover = false; } return; }
        if (cover is not null && !folderCover || target is { CoverSha256.Length: > 0 }) return;
        try
        {
            if (await FolderCover.ComposeAsync(JS, images, CancellationToken.None) is { } composed
                && ReferenceEquals(coverSource, images) && (cover is null || folderCover))
                (cover, folderCover) = (composed, true);
        }
        catch (JSException) { }
        StateHasChanged();
    }

    private void DropFolderCover()
    {
        (cover, folderCover) = (null, false);
        pendingFocus = "pe-cover";
    }

    private async Task ChooseCover(InputFileChangeEventArgs args)
    {
        try
        {
            if (args.File.Size > 10 * 1024 * 1024) throw new InvalidOperationException("Choose an image smaller than 10 MB.");
            var resized = await args.File.RequestImageFileAsync("image/jpeg", 512, 512);
            await using var stream = resized.OpenReadStream(512 * 1024);
            using var output = new MemoryStream();
            await stream.CopyToAsync(output);
            cover = "data:image/jpeg;base64," + Convert.ToBase64String(output.ToArray());
            folderCover = false; error = null;
        }
        catch (Exception exception) { error = NoticeText.Error(exception); }
    }

    private async Task PasteCover()
    {
        coverError = null;
        if (await JS.InvokeAsync<string?>("familyhub.clipboardImage") is not { } image) { coverError = "Copy an image first, then paste it here."; return; }
        PasteImage(image);
        if (coverError is null) await JS.InvokeVoidAsync("familyhub.closeDialog", "pe-settings-dialog", "pe-settings");
    }

    /// <summary>An image pasted with Ctrl+V anywhere on the screen becomes the cover.</summary>
    [JSInvokable]
    public void PasteImage(string image)
    {
        if (image.StartsWith("data:image/jpeg;base64,", StringComparison.Ordinal) && image.Length <= 1_400_000) (cover, coverError, folderCover) = (image, null, false);
        else coverError = "That image couldn't be used. Try another one.";
        StateHasChanged();
    }

    private Task OpenSettings()
    {
        coverError = null;
        return JS.InvokeVoidAsync("familyhub.showDialog", "pe-settings-dialog", "pe-settings-close", "pe-settings").AsTask();
    }

    // Leaving

    private Task Leave() => Dirty ? ConfirmDiscard(null) : Left.InvokeAsync(null);

    public async Task ConfirmDiscard(Func<Task>? next)
    {
        leaving = next;
        await JS.InvokeVoidAsync("familyhub.showDialog", "pe-discard-dialog", "pe-keep", "pe-back");
    }

    private Task KeepEditing()
    {
        leaving = null;
        return JS.InvokeVoidAsync("familyhub.closeDialog", "pe-discard-dialog", "pe-back").AsTask();
    }

    private async Task Discard()
    {
        await JS.InvokeVoidAsync("familyhub.closeDialog", "pe-discard-dialog", "content");
        await Left.InvokeAsync(leaving);
    }

    public void Dispose()
    {
        disposed = true;
        Session.Changed -= SessionChanged;
        CancelSearch();
        nameLookup?.Cancel();
        self?.Dispose();
    }
}
