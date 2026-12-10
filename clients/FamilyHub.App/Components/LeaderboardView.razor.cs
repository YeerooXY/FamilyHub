using System.Text.Json;
using FamilyHub.Client.Core;
using Microsoft.AspNetCore.Components;
using Microsoft.JSInterop;

namespace FamilyHub.App.Components;

public partial class LeaderboardView
{
    private readonly CancellationTokenSource lifetime = new();
    private CancellationTokenSource? active;
    private DotNetObjectReference<LeaderboardView>? reference;
    private IJSObjectReference? module;
    private ElementReference surface;
    private string category = "wordle", period = "month";
    private string? sort, error;
    private string DefaultSort => category == "sudoku" ? "solved" : "win_rate";
    private (string Server, string User, bool Connected) identity;
    private LeaderboardResult? data;
    private int presentation, accountVersion;
    private bool? phone;
    private bool loading = true, personal, disposed, needsSignIn, snapshotWarning, reconnecting;

    protected override Task OnInitializedAsync()
    {
        identity = Identity;
        Session.Changed += SessionChanged;
        return Load();
    }

    private bool refocusSort;

    protected override async Task OnAfterRenderAsync(bool firstRender)
    {
        // The table is inert while it reloads, which drops focus from the column header that was used.
        if (refocusSort && !loading && data is { } shown)
        {
            refocusSort = false;
            try
            {
                // The new table can appear a moment after this render (the crossfade swaps it in), so try again briefly.
                for (var attempt = 0; attempt < 4 && !disposed && module is not null; attempt++)
                {
                    if (await module.InvokeAsync<bool>("restoreSortFocus", "lb-sort-" + shown.Sort)) break;
                    await Task.Delay(60);
                }
            }
            catch (JSDisconnectedException) { }
        }
        if (!firstRender) return;
        try
        {
            module = await JS.InvokeAsync<IJSObjectReference>("import", "./leaderboard.js");
            if (disposed) { await module.DisposeAsync(); return; }
            reference = DotNetObjectReference.Create(this);
            await module.InvokeVoidAsync("bindLeaderboard", surface, reference);
            if (!disposed) _ = RefreshToday(lifetime.Token);
        }
        catch (JSDisconnectedException) { }
    }

    [JSInvokable]
    public Task ResizeLeaderboard(bool compact) => InvokeAsync(() =>
    {
        if (disposed || phone == compact) return;
        phone = compact;
        StateHasChanged();
    });

    private (string Server, string User, bool Connected) Identity => (Session.Server, Session.User, Session.Connected);

    private void SessionChanged() => _ = InvokeAsync(async () =>
    {
        if (disposed || reconnecting || identity == Identity) return;
        var old = identity;
        identity = Identity;
        if (old.Server != identity.Server || old.User != identity.User)
        {
            data = null;
            accountVersion++;
        }
        await Load();
    });

    private Task SelectCategory(string value)
    {
        if (category == value) return Task.CompletedTask;
        category = value;
        sort = null;
        return ChangeSelection();
    }

    private Task SelectPeriod(string value)
    {
        if (period == value) return Task.CompletedTask;
        period = value;
        return ChangeSelection();
    }

    private Task SelectSort(string value)
    {
        if ((sort ?? DefaultSort) == value) return Task.CompletedTask;
        sort = value;
        refocusSort = true;
        return ChangeSelection();
    }

    private Task ChangeSelection()
    {
        // A public period never appears in the Today view while its privacy status is being checked.
        if (data?.Hidden is not null || category == "wordle" && period == "today") data = null;
        return Load();
    }

    private async Task Retry()
    {
        if (loading || reconnecting || disposed) return;
        if (!Session.Connected || needsSignIn)
        {
            loading = reconnecting = true;
            try { await Session.ReconnectAsync(); }
            finally { reconnecting = false; }
            if (disposed) return;
            if (identity.Server != Session.Server || identity.User != Session.User)
            {
                data = null;
                accountVersion++;
            }
            identity = Identity;
        }
        await Load();
    }

    private async Task Load(bool quietly = false)
    {
        active?.Cancel();
        using var request = CancellationTokenSource.CreateLinkedTokenSource(lifetime.Token);
        active = request;
        var token = request.Token;
        var (requestedCategory, requestedPeriod, requestedSort) = (category, period, category is "wordle" or "sudoku" ? sort ?? DefaultSort : sort);
        var requestedAccount = (Session.Server, Session.User);
        loading = !quietly;
        if (!quietly) { error = null; snapshotWarning = false; }
        StateHasChanged();
        try
        {
            if (!Session.Connected || Session.Api is not { } api)
                throw new HttpRequestException();
            for (var attempt = 0; ; attempt++)
            {
                using var timeout = CancellationTokenSource.CreateLinkedTokenSource(token);
                timeout.CancelAfter(TimeSpan.FromSeconds(8));
                var result = await api.GetLeaderboardAsync(requestedCategory, requestedPeriod, requestedSort, timeout.Token).WaitAsync(timeout.Token);
                if (token.IsCancellationRequested || requestedAccount != (Session.Server, Session.User)) return;
                if (result.Category != requestedCategory || result.Period != requestedPeriod ||
                    requestedSort is not null && result.Sort != requestedSort ||
                    result.Rows is null || result.Stats is null || result.Notes is null ||
                    result.Stats.Any(stat => stat is null || string.IsNullOrWhiteSpace(stat.Id)) ||
                    result.Rows.Any(row => row is null || row.Values is null || string.IsNullOrWhiteSpace(row.ProfileId)) ||
                    result.Rows.Select(row => row.ProfileId).Distinct().Count() != result.Rows.Length ||
                    result.Records is { } records && (records.Any(record => record is null || string.IsNullOrWhiteSpace(record.Id)) ||
                        records.Select(record => record.Id).Distinct().Count() != records.Length))
                    throw new JsonException("Invalid leaderboard response.");
                if (data is null || data.Category != result.Category || data.Period != result.Period || data.Sort != result.Sort)
                    presentation++;
                data = result;
                needsSignIn = false;
                error = null;
                loading = false;
                snapshotWarning = result.SnapshotAgeSeconds > 1 && attempt == 3;
                StateHasChanged();
                if (result.SnapshotAgeSeconds <= 1 || attempt == 3) break;
                await Task.Delay(TimeSpan.FromSeconds(2.5), token);
            }
        }
        catch (OperationCanceledException) when (token.IsCancellationRequested) { }
        catch (Exception failure) when (failure is HttpRequestException or FamilyHubApiException or OperationCanceledException or JsonException or InvalidDataException)
        {
            if (token.IsCancellationRequested || requestedAccount != (Session.Server, Session.User)) return;
            needsSignIn = failure is FamilyHubApiException { RequiresSignIn: true };
            if (data?.Category != requestedCategory || data?.Period != requestedPeriod ||
                requestedSort is not null && data?.Sort != requestedSort || needsSignIn)
                data = null;
            if (data?.SnapshotAgeSeconds > 1) snapshotWarning = true;
            else if (!quietly) error = "Could not load the leaderboard.";
        }
        finally
        {
            if (ReferenceEquals(active, request))
            {
                active = null;
                loading = false;
                if (!disposed) StateHasChanged();
            }
        }
    }

    private async Task RefreshToday(CancellationToken token)
    {
        using var timer = new PeriodicTimer(TimeSpan.FromMinutes(1));
        try
        {
            while (await timer.WaitForNextTickAsync(token))
                if (Session.UiActive && Session.Connected && category == "wordle" && period == "today" && active is null)
                    await InvokeAsync(() => Load(quietly: true));
        }
        catch (OperationCanceledException) when (disposed) { }
    }

    private static string EmptyMessage(string mode) => mode switch
    {
        "wordle" => "Finish a Wordle puzzle to appear for this period.",
        "music" => "Listen with history enabled to appear for this period.",
        "movies" => "Watch a movie to appear for this period.",
        "sudoku" => "Solve a Sudoku puzzle to appear for this period.",
        _ => "Records appear here as your family plays, listens and watches."
    };

    public async ValueTask DisposeAsync()
    {
        disposed = true;
        Session.Changed -= SessionChanged;
        lifetime.Cancel();
        active = null;
        lifetime.Dispose();
        if (module is not null)
        {
            try
            {
                await module.InvokeVoidAsync("unbindLeaderboard", surface);
                await module.DisposeAsync();
            }
            catch (JSDisconnectedException) { }
        }
        reference?.Dispose();
    }
}
