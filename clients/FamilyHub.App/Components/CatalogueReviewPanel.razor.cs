using System.Text.Json;
using System.Text.Json.Serialization;
using FamilyHub.App.Services;
using FamilyHub.Client.Core;
using Microsoft.AspNetCore.Components;
using Microsoft.Extensions.Localization;
using Microsoft.JSInterop;

namespace FamilyHub.App.Components;

public partial class CatalogueReviewPanel
{
    [Parameter] public EventCallback<PlaylistReviewGap> OpenPlaylist { get; set; }

    internal sealed record Category(string Id, string Label, string Empty, bool AdminOnly = true);
    public sealed record SongReport(string Key, string Id, string Title, string Artist, string Profile, string Reason, long Time,
        bool Replacing = false, [property: JsonPropertyName("replacement_error")] string? ReplacementError = null);
    public sealed record RecordingChoice(string Key, string Title, string Artist, bool IsReport, SourceQualityCandidate? Candidate);
    public sealed record RecordingOpenRequest(string Key, string Title, string Artist, bool IsReport, bool Replacing, SourceQualityCandidate? Candidate = null);
    private sealed record SongReports(List<SongReport> Reports);
    public sealed record FixedEntry(string Id, string ListeningId, string Title, string Artist, string Reason, long Time, bool IsMetadata);

    internal static readonly Category[] Categories =
    [
        new("playlists", "Missing from playlists", "No missing playlist recordings."),
        new("damaged", "Damaged audio", "No damaged audio to review."),
        new("unofficial", "Unofficial uploads", "No unofficial uploads with an official alternative."),
        new("metadata", "Song details", "No song details to review.", false),
        new("trimming", "Trimming", "No trimming requests.", false),
        new("reports", "Song reports", "No open song reports."),
        new("fixed", "Fixed recordings and details", "No recent fixes.")
    ];

    internal const int PageSize = 50;
    internal const int MaxPageSize = 10000;

    private readonly Dictionary<string, int> limits = new();
    private readonly CancellationTokenSource lifetime = new();
    private CatalogueReviewSnapshot? data;
    private SourceQualitySnapshot quality = new();
    private List<SongReport> reports = [];
    private CatalogueReviewDialogs? dialogs;
    private string? active;
    private string? identity, error, announcement, pendingFocus;
    private bool loading, saving, disposed, wasOnline, reconnecting, followingUp;
    private int snapshotRetries;
    private DateTimeOffset snapshotAt;
    private string workView = "choice";

    private bool Online => Session.Connected && Session.Api is not null;
    private bool Unavailable => !Online || loading || saving;
    private string Identity => Session.Server + "\n" + Session.User;
    private bool SnapshotStale => data?.SnapshotAgeSeconds > 1;

    private async Task RetryReview()
    {
        if (reconnecting) return;
        reconnecting = true;
        try
        {
            if (!Online) await Session.ReconnectAsync();
            await Refresh();
        }
        finally { reconnecting = false; }
    }

    protected override void OnInitialized() => Session.Changed += Changed;

    protected override async Task OnAfterRenderAsync(bool firstRender)
    {
        if (firstRender) await UpdateConnection();
        if (pendingFocus is { } id)
        {
            pendingFocus = null;
            await JS.InvokeVoidAsync("familyhub.focus", id);
        }
    }

    private void Changed()
    {
        if (!disposed) _ = InvokeAsync(UpdateConnection);
    }

    private async Task UpdateConnection()
    {
        if (disposed) return;
        var currentIdentity = Identity;
        var changed = identity != currentIdentity;
        var reconnected = Online && !wasOnline;
        wasOnline = Online;
        if (changed)
        {
            identity = currentIdentity;
            if (data is not null)
                await JS.InvokeVoidAsync("familyhub.focusIfWithin", ".srv-review-overview, #catalogue-back, #catalogue-category-panel", "catalogue-review-title");
            data = null;
            quality = new();
            reports = [];
            limits.Clear();
            workView = "choice";
            active = null;
            error = announcement = null;
            if (dialogs?.HasEditing == true) await Close();
            if (dialogs?.HasRecordingChoice == true) await dialogs.CloseRecording("catalogue-review-title");
        }
        if ((changed || reconnected) && Online && !loading && !saving) await Refresh();
        else StateHasChanged();
    }

    private IEnumerable<Category> VisibleCategories(CatalogueReviewSnapshot snapshot) =>
        Categories.Where(c => (snapshot.CanEdit || !c.AdminOnly) && c.Id != "fixed" && (workView != "queue" || (c.Id != "reports" && c.Id != "trimming")));

    private void SelectCategory(Category category)
    {
        if (loading || saving) return;
        active = category.Id;
        pendingFocus = "catalogue-category-title";
    }

    private void BackToCategoryList()
    {
        if (loading || saving) return;
        pendingFocus = active == "fixed" ? "catalogue-view-fixed" : "catalogue-filter-" + active;
        active = null;
    }

    private async Task ChangeWorkView(string view)
    {
        if (Unavailable || view == workView) return;
        await RefreshForView(view);
    }

    private void QueueSnapshotRefresh()
    {
        if (disposed) return;
        if (!SnapshotStale) return;
        if (snapshotRetries >= 3) return;
        snapshotRetries++;
        _ = Task.Delay(TimeSpan.FromSeconds(2.5), lifetime.Token).ContinueWith(
            async t => { if (!t.IsCanceled && !disposed) await InvokeAsync(() => { followingUp = true; return Refresh(); }); },
            TaskScheduler.Default);
    }

    public Task Refresh() => RefreshForView(workView);

    private async Task RefreshForView(string requestedView)
    {
        if (Unavailable || disposed || Session.Api is not { } api) return;
        if (!followingUp) snapshotRetries = 0;
        followingUp = false;
        loading = true;
        var requestIdentity = Identity;
        StateHasChanged();
        try
        {
            using var request = CancellationTokenSource.CreateLinkedTokenSource(lifetime.Token);
            request.CancelAfter(TimeSpan.FromSeconds(5));
            var limit = Math.Max(Limit("playlists"), Math.Max(Limit("metadata"), Limit("trimming")));
            var result = await api.RequestJsonAsync<CatalogueReviewSnapshot>(HttpMethod.Get,
                $"/api/catalogue/review?limit={limit}&work={(requestedView == "queue" ? "queue" : "choice")}", cancellationToken: request.Token).WaitAsync(request.Token);
            var newQuality = new SourceQualitySnapshot();
            List<SongReport> newReports = [];
            if (result.CanEdit)
            {
                var qualityTask = api.RequestJsonAsync<SourceQualitySnapshot>(HttpMethod.Get, "/api/catalogue/source-quality", cancellationToken: request.Token);
                var reportTask = api.RequestJsonAsync<SongReports>(HttpMethod.Get, "/api/catalogue/reports", cancellationToken: request.Token);
                await Task.WhenAll(qualityTask, reportTask).WaitAsync(request.Token);
                newQuality = await qualityTask;
                newReports = (await reportTask).Reports;
            }
            if (disposed || Identity != requestIdentity) return;
            if (data?.CanEdit == true && !result.CanEdit)
            {
                if (dialogs?.HasEditing == true)
                    await dialogs.CloseMetadata(null, "catalogue-review-title");
                await JS.InvokeVoidAsync("familyhub.focusIfWithin", "#catalogue-view-fixed, #catalogue-category-panel, #catalogue-filter-playlists, #catalogue-filter-damaged, #catalogue-filter-unofficial, #catalogue-filter-reports", "catalogue-review-title");
                if (dialogs?.HasRecordingChoice == true) await dialogs.CloseRecording("catalogue-review-title");
            }
            data = result;
            error = null;
            snapshotAt = DateTimeOffset.UtcNow.AddSeconds(-Math.Max(0, result.SnapshotAgeSeconds));
            quality = newQuality;
            reports = newReports;
            if (workView != requestedView)
                pendingFocus = requestedView == "queue" ? "review-action-heading" : "catalogue-view-queue";
            workView = requestedView;
            if (!result.CanEdit && Categories.Any(c => c.Id == active && c.AdminOnly)) active = null;
        }
        catch (OperationCanceledException) when (disposed) { }
        catch (Exception) { if (Identity == requestIdentity) error = "Could not load song review."; }
        finally
        {
            loading = false;
            if (!disposed)
            {
                if (Identity != requestIdentity && data is null && Online) await Refresh();
                else { StateHasChanged(); QueueSnapshotRefresh(); }
            }
        }
    }

    internal static string Aria(bool value) => value ? "true" : "false";
    private int Limit(string category) => limits.GetValueOrDefault(category, PageSize);
    private int Count(string category) => Count(data, quality, reports, category, workView);

    internal static int Count(CatalogueReviewSnapshot? snapshot, SourceQualitySnapshot quality, IReadOnlyList<SongReport> reports, string category, string workView) => category switch
    {
        "playlists" => snapshot?.PlaylistGapsTotal ?? 0,
        "metadata" => snapshot?.MetadataTotal ?? 0,
        "trimming" => snapshot?.TrimmingTotal ?? 0,
        "reports" => reports.Count,
        "fixed" => quality.Fixed.Count + (snapshot?.MetadataFixed.Count ?? 0),
        _ => QualityRows(quality, category, workView).Count()
    };

    internal static IEnumerable<SourceQualitySong> QualityRows(SourceQualitySnapshot quality, string category, string workView) =>
        quality.Songs.Where(r => (r.Verdict == "suspect") == (category == "damaged")
            && (r.RetryAt > 0 || r.Replacing || r.Queued) == (workView == "queue"));

    internal static IEnumerable<FixedEntry> FixedRows(CatalogueReviewSnapshot snapshot, SourceQualitySnapshot quality, IStringLocalizer localizer) =>
        quality.Fixed.Select(r => new FixedEntry(r.Id, r.ReplacedBy, r.Title, r.Artist, "Recording replaced.", r.FixedAt, false))
            .Concat(snapshot.MetadataFixed.Select(r => new FixedEntry(r.Id, r.Id, r.Title, r.Artist,
                localizer["Updated {0}.", string.Join(", ", r.Fields.Select(field => localizer[field].Value))].Value, r.FixedAt, true)))
            .OrderByDescending(r => r.Time);

    private async Task ShowMore()
    {
        if (Unavailable || active is not { } category) return;
        var previous = Limit(category);
        limits[category] = Math.Min(MaxPageSize, previous + PageSize);
        if (category is "playlists" or "metadata" or "trimming")
        {
            await Refresh();
            if (error is not null) { limits[category] = previous; return; }
        }
        if (active == category && (Count(category) <= Limit(category) || Limit(category) == MaxPageSize))
            pendingFocus = "catalogue-category-title";
        announcement = L["{0} more songs shown.", Math.Clamp(Count(category) - previous, 0, PageSize)].Value;
    }

    private async Task Play(string id)
    {
        var requestedAt = MusicPlayer.PlaybackTimestamp();
        if (Player.FollowingHost || Session.Library.FirstOrDefault(t => t.Id == id && t.Saved) is not { } track) return;
        try { await Player.PlayAsync(track, requestedAt: requestedAt, list: new() { GoesOn = false }); }
        catch (Exception) { error = "Could not play this recording. Try listening again."; }
    }

    private Task KeepRecording(SourceQualitySong row) => row.Replacing ? Task.CompletedTask :
        Write(HttpMethod.Post, "/api/catalogue/source-quality/" + Uri.EscapeDataString(row.Id) + "/dismiss", new { }, "Recording kept.");

    private Task ReplaceAll(string category) =>
        Mutate(async api =>
        {
            var result = await api.RequestJsonAsync<JsonElement>(HttpMethod.Post, "/api/catalogue/source-quality/replace-all",
                new { group = category }, lifetime.Token);
            return $"{result.GetProperty("queued").GetInt32()} replacements queued.";
        });

    private Task ResolveTrimming(string id) =>
        Write(HttpMethod.Post, $"/api/catalogue/trimming/{id}/resolve", new { }, "Trimming request resolved.");

    private Task ResolveReport(SongReport row) => row.Replacing ? Task.CompletedTask :
        Write(HttpMethod.Post, "/api/catalogue/reports/resolve", new { key = row.Key }, "Song report resolved.");

    private Task ResolveAll((string Category, IEnumerable<string> VisibleIds) request) =>
        Mutate(async api =>
        {
            var resolved = 0;
            foreach (var ids in request.VisibleIds.Chunk(100))
            {
                var result = await api.RequestJsonAsync<JsonElement>(HttpMethod.Post, $"/api/catalogue/{request.Category}/resolve-all", new { ids }, lifetime.Token);
                resolved += result.GetProperty("resolved").GetInt32();
            }
            return $"{resolved} items marked resolved.";
        });

    private Task Undo(FixedEntry row) =>
        Write(HttpMethod.Post, $"/api/catalogue/{(row.IsMetadata ? "metadata" : "source-quality")}/{row.Id}/undo", new { },
            row.IsMetadata ? "Automatic details removed." : "Original recording restored.", reloadLibrary: true);

    private Task Write(HttpMethod method, string path, object body, string success, bool reloadLibrary = false) =>
        Mutate(async api =>
        {
            await api.RequestJsonAsync<JsonElement>(method, path, body, lifetime.Token);
            return success;
        }, reloadLibrary);

    private async Task Mutate(Func<FamilyHubApi, Task<string>> change, bool reloadLibrary = false)
    {
        if (Unavailable || disposed || Session.Api is not { } api) return;
        var requestIdentity = Identity;
        var category = active;
        saving = true;
        error = null;
        string? failureMessage = null;
        try
        {
            var result = await change(api);
            if (disposed || Identity != requestIdentity) return;
            await JS.InvokeVoidAsync("FamilyHubNotices.toast", result);
            if (active == category) pendingFocus = "catalogue-category-title";
            if (reloadLibrary) await Session.RefreshAsync(background: true);
        }
        catch (OperationCanceledException) when (disposed) { }
        catch (Exception failure)
        {
            failureMessage = NoticeText.Error(failure, "Could not update song review. Refresh and try again.");
        }
        finally
        {
            saving = false;
            if (!disposed) await Refresh();
            if (!disposed && Identity == requestIdentity && failureMessage is not null) error = failureMessage;
        }
    }

    private void OpenRecording(RecordingOpenRequest request) =>
        dialogs?.OpenRecording(request.Key, request.Title, request.Artist, request.IsReport, request.Replacing, request.Candidate);

    private void SetSaving(bool value) => saving = value;
    private void SetError(string message) => error = message;
    private void SetPendingFocus(string id) => pendingFocus = id;

    private void OnReplacementQueued(RecordingChoice choice)
    {
        if (choice.IsReport)
            reports = reports.Select(row => row.Key == choice.Key ? row with { Replacing = true, ReplacementError = null } : row).ToList();
        else
            quality = quality with { Songs = quality.Songs.Select(row => row.Id == choice.Key ? row with { Replacing = true, Queued = true, Error = null } : row).ToList() };
    }

    private Task OnMetadataSaved() => Session.RefreshAsync(background: true);

    private Task Open(MetadataRequest row) =>
        Unavailable || dialogs is null ? Task.CompletedTask : dialogs.OpenMetadata(row);

    private Task Close() =>
        dialogs is null ? Task.CompletedTask : dialogs.CloseMetadata(data);

    public void Dispose()
    {
        disposed = true;
        Session.Changed -= Changed;
        lifetime.Cancel();
        lifetime.Dispose();
    }
}
