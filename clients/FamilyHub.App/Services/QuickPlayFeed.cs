using FamilyHub.Client.Core;

namespace FamilyHub.App.Services;

/// <summary>Keeps a Quick play queue going: asks the server for the next songs, never repeating one, whenever the
/// queue runs low. It belongs to the player page, so it keeps working after the Quick play screen is closed.</summary>
public sealed class QuickPlayFeed(Func<IReadOnlyCollection<string>, int, CancellationToken, Task<List<MusicTrack>>> fetch)
{
    public const int LowWater = 10, MaxExclude = 1000;
    private static readonly TimeSpan Retry = TimeSpan.FromSeconds(20);
    private readonly HashSet<string> seen = new(StringComparer.Ordinal);
    private readonly List<string> order = [];
    private readonly CancellationTokenSource stopped = new();
    private DateTime nextTry;
    private int round;

    public bool Busy { get; private set; }
    public bool Owns(string id) => seen.Contains(id);

    public void Begin(IEnumerable<MusicTrack> tracks)
    {
        foreach (var track in tracks) Remember(track.Id);
    }

    private void Remember(string id)
    {
        if (seen.Add(id)) order.Add(id);
    }

    /// <summary>Fetches one more batch. Returns the songs not yet seen, or none when the server has no more or failed.</summary>
    public async Task<List<MusicTrack>> NextAsync()
    {
        if (Busy || stopped.IsCancellationRequested || DateTime.UtcNow < nextTry) return [];
        Busy = true;
        try
        {
            var exclude = order.Count > MaxExclude ? order.GetRange(order.Count - MaxExclude, MaxExclude) : order;
            var found = (await fetch(exclude, ++round, stopped.Token)).Where(track => seen.Add(track.Id)).ToList();
            foreach (var track in found) order.Add(track.Id);
            // An empty answer means the library is used up for these choices: try again later, not in a loop.
            if (found.Count == 0) nextTry = DateTime.UtcNow + Retry;
            return found;
        }
        catch (Exception error) when (error is FamilyHubApiException or HttpRequestException or OperationCanceledException
                                      or InvalidDataException or System.Text.Json.JsonException)
        {
            nextTry = DateTime.UtcNow + Retry;
            return [];
        }
        finally { Busy = false; }
    }

    public void Stop() => stopped.Cancel();
}
