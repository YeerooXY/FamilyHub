using FamilyHub.Client.Core;
using Microsoft.AspNetCore.Components;

namespace FamilyHub.App.Components;

// The heart rate a watch measured joins the workout it belongs to, once the watch's own app has put it into the phone's health store.
// It is looked up when Fitness opens, after a workout, when Past workouts opens and when the app comes back to the front, for
// example from the watch's app.
public partial class FitnessView
{
    [Inject] IServiceProvider Services { get; set; } = null!;
    readonly SemaphoreSlim looking = new(1);
    readonly CancellationTokenSource closing = new();

    protected override void OnInitialized() => Session.UiActiveChanged += CameBack;
    // Devices looks again by itself and says what it found.
    void CameBack() { if (Session.UiActive && !disposed && screen != "devices") _ = InvokeAsync(() => AddHeart()); }

    /// <summary>How many workouts got a heart rate, and how many still have none; null when they could not be looked up.</summary>
    /// <param name="fresh">Whether the entries were read from the server just now.</param>
    async Task<(int Added, int Missing)?> AddHeart(bool fresh = false)
    {
        if (!Wanted) return null;
        await looking.WaitAsync();
        try
        {
            // A heart rate is saved with its whole entry, and that may have been corrected on another device since Fitness opened.
            if (!fresh)
            {
                using var timeout = new CancellationTokenSource(TimeSpan.FromSeconds(10));
                Replace(await FetchAsync(timeout.Token));
            }
            var (store, profile, added, missing) = ((IHealthStore)Services.GetService(typeof(IHealthStore))!, Profile, 0, 0);
            await foreach (var workout in WatchHeart.FindAsync(store, entries, DateTimeOffset.UtcNow, closing.Token))
            {
                if (!Wanted || profile != Profile) return null;
                if (workout.Missing) missing++; else if (workout.New) added++;
                // Each entry as it is now: a set may have been corrected here in the meantime.
                var better = workout.Found.Select(item => entries.FirstOrDefault(entry => entry.Id == item.Key) is { } entry ? WatchHeart.With(entry, item.Value) : null).OfType<PendingFitness>();
                if ((await Task.WhenAll(better.Select(SaveAsync))).Contains(false)) return null;
                if (workout.Found.Count > 0) StateHasChanged();
            }
            return (added, missing);
        }
        catch (Exception problem) when (problem is HttpRequestException or OperationCanceledException) { return null; }
        catch (Exception problem) { Session.Report("fitness", "health_read_failed", problem); return null; }
        finally { looking.Release(); }
    }

    // A running workout is still being written; its summary looks again.
    bool Wanted => !running && !disposed && FitnessLocal.WatchHeartComes(Services, Session);
}
