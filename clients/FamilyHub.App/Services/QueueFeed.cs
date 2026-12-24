using FamilyHub.Client.Core;

namespace FamilyHub.App.Services;

/// <summary>Keeps a queue going (Quick play, the radio of a song, or similar songs after the end of any other list): asks the server for the next songs, never repeating one,
/// whenever the queue runs low. It belongs to the player page, so it keeps working after the screen that started it is closed.
/// The fetch gets the songs to leave out, the number of the request and where to put songs as they come in.</summary>
public sealed class QueueFeed(Func<IReadOnlyCollection<string>, int, Action<IEnumerable<MusicTrack>>, CancellationToken, Task> fetch)
{
    public const int LowWater = 10, ListEnd = 3, MaxExclude = 1000;
    private static readonly TimeSpan Retry = TimeSpan.FromSeconds(20);
    private readonly HashSet<string> seen = new(StringComparer.Ordinal);
    private readonly List<string> order = [];
    private readonly CancellationTokenSource stopped = new();
    private DateTime nextTry;
    private int round;

    public bool Busy { get; private set; }

    public void Begin(IEnumerable<MusicTrack> tracks)
    {
        foreach (var track in tracks) Remember(track.Id);
    }

    private void Remember(string id)
    {
        if (seen.Add(id)) order.Add(id);
    }

    /// <summary>Fetches one more batch and appends the songs not yet seen; none when the server has no more or failed.</summary>
    public async Task FillAsync(Action<List<MusicTrack>> append)
    {
        if (Busy || stopped.IsCancellationRequested || DateTime.UtcNow < nextTry) return;
        Busy = true;
        try
        {
            var exclude = order.Count > MaxExclude ? order.GetRange(order.Count - MaxExclude, MaxExclude) : order;
            var found = 0;
            await fetch(exclude, ++round, songs =>
            {
                var fresh = songs.Where(track => seen.Add(track.Id)).ToList();
                order.AddRange(fresh.Select(track => track.Id));
                found += fresh.Count;
                if (fresh.Count > 0 && !stopped.IsCancellationRequested) append(fresh);
            }, stopped.Token);
            // An empty answer means there is nothing more for now: try again later, not in a loop.
            if (found == 0) nextTry = DateTime.UtcNow + Retry;
        }
        catch (Exception error) when (error is FamilyHubApiException or HttpRequestException or OperationCanceledException
                                      or InvalidDataException or InvalidOperationException or System.Text.Json.JsonException)
        {
            nextTry = DateTime.UtcNow + Retry;
        }
        finally { Busy = false; }
    }

    public void Stop() => stopped.Cancel();
}
