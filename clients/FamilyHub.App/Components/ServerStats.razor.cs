using FamilyHub.Client.Core;
using Microsoft.AspNetCore.Components;
using Microsoft.JSInterop;

namespace FamilyHub.App.Components;

public partial class ServerStats
{
    [Parameter] public RenderFragment? ChildContent { get; set; }
    [Parameter] public EventCallback RefreshReview { get; set; }
    [Parameter] public bool Leaderboard { get; set; }
    [Parameter] public bool Embedded { get; set; }

    private ServerStatistics? data;
    private ServerSeedingSection? seeding;
    private string period = "month";
    private string? error, requestedIdentity;
    private bool fetching, reconnecting, needsSignIn, disposed, followingUp;
    private DateTimeOffset snapshotAt;
    private int snapshotRetries;
    private readonly CancellationTokenSource lifetime = new();

    private bool Offline => !Session.Connected || Session.Api is null;
    private bool Refreshing => fetching || reconnecting;
    private string Identity => Session.Server + "\n" + Session.User;
    private bool SnapshotStale => data?.SnapshotAgeSeconds > 1;

    protected override void OnInitialized() => Session.Changed += Changed;

    private async Task SetPeriod(string value)
    {
        if (period == value) return;
        await JS.InvokeVoidAsync("familyhub.captureLeaderboard");
        period = value;
    }

    private Task RefreshSeeding() => seeding?.RefreshAsync() ?? Task.CompletedTask;

    private async Task RefreshPage()
    {
        if (disposed || Refreshing) return;
        if (Offline || needsSignIn)
        {
            await RefreshNow();
            if (!disposed && !Offline) await Task.WhenAll(RefreshReview.InvokeAsync(), RefreshSeeding());
            return;
        }
        await Task.WhenAll(Refresh(), RefreshReview.InvokeAsync(), RefreshSeeding());
    }

    private async Task RefreshNow()
    {
        if (Refreshing) return;
        if (Offline || needsSignIn)
        {
            reconnecting = true;
            try { await Session.ReconnectAsync(); }
            finally { reconnecting = false; }
        }
        await Refresh();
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

    private async Task Refresh()
    {
        if (Refreshing || disposed || Offline) return;
        if (!followingUp) snapshotRetries = 0;
        followingUp = false;
        var identity = requestedIdentity = Identity;
        fetching = true;
        StateHasChanged();
        try
        {
            using var request = CancellationTokenSource.CreateLinkedTokenSource(lifetime.Token);
            request.CancelAfter(TimeSpan.FromSeconds(5));
            var api = Session.Api!;
            ServerStatistics result;
            try
            {
                result = await api.GetServerStatsAsync(request.Token, leaderboard: Leaderboard).WaitAsync(request.Token);
            }
            catch (FamilyHubApiException failure) when (Leaderboard && data is null && failure.StatusCode == 503)
            {
                // A cold snapshot can still be building after the first request returns.
                await Task.Delay(TimeSpan.FromSeconds(1), request.Token);
                result = await api.GetServerStatsAsync(request.Token, leaderboard: true).WaitAsync(request.Token);
            }
            if (disposed || identity != Identity) return;
            if (Leaderboard) await JS.InvokeVoidAsync("familyhub.captureLeaderboard").AsTask().WaitAsync(request.Token);
            await JS.InvokeVoidAsync("familyhub.captureStatsFocus").AsTask().WaitAsync(request.Token);
            data = result;
            Session.UpdateTopListener(result);
            needsSignIn = false;
            error = null;
            snapshotAt = DateTimeOffset.UtcNow.AddSeconds(-Math.Max(0, result.SnapshotAgeSeconds));
        }
        catch (OperationCanceledException) when (lifetime.IsCancellationRequested) { return; }
        catch (OperationCanceledException) { error = "The server did not answer in time. Check your connection and try again."; }
        catch (FamilyHubApiException failure) when (failure.RequiresSignIn)
        { needsSignIn = true; error = "Your session expired. Retry to reconnect."; }
        catch (Exception) { error = Leaderboard ? "Could not load the leaderboard." : "Could not load automatic work."; }
        finally
        {
            fetching = false;
            if (!disposed) { await UpdateIdentity(); QueueSnapshotRefresh(); }
        }
    }

    private void Changed() { if (!disposed) _ = InvokeAsync(UpdateIdentity); }

    private async Task UpdateIdentity()
    {
        if (disposed) return;
        if (requestedIdentity != Identity)
        {
            data = null;
            if (!fetching) await Refresh();
        }
        StateHasChanged();
    }

    protected override async Task OnAfterRenderAsync(bool firstRender)
    {
        if (firstRender)
        {
            if (Leaderboard) _ = RefreshVisibleLeaderboard();
            await UpdateIdentity();
        }
        await JS.InvokeVoidAsync("familyhub.animateLeaderboard");
        await JS.InvokeVoidAsync("familyhub.restoreStatsFocus");
    }

    private async Task RefreshVisibleLeaderboard()
    {
        using var timer = new PeriodicTimer(TimeSpan.FromMinutes(1));
        try
        {
            while (await timer.WaitForNextTickAsync(lifetime.Token))
                if (Leaderboard && Session.UiActive && !Offline)
                    await InvokeAsync(Refresh);
        }
        catch (OperationCanceledException) when (disposed) { }
    }

    public void Dispose()
    {
        disposed = true;
        Session.Changed -= Changed;
        lifetime.Cancel();
        lifetime.Dispose();
    }
}
