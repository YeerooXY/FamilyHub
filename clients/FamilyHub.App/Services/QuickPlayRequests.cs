using System.Text.Json;
using System.Text.Json.Serialization;
using FamilyHub.Client.Core;

namespace FamilyHub.App.Services;

internal sealed class QuickPlayRequests : IDisposable
{
    private CancellationTokenSource? active;

    public async Task Run<T>(Func<CancellationToken, Task<T>> request, Action<T> success, Action<string> failure, int delay = 250)
    {
        Dispose();
        using var current = new CancellationTokenSource();
        active = current;
        var token = current.Token;
        try
        {
            if (delay > 0) await Task.Delay(delay, token);
            var result = await request(token);
            if (!token.IsCancellationRequested) success(result);
        }
        catch (OperationCanceledException) when (token.IsCancellationRequested) { }
        catch (Exception error) when (error is FamilyHubApiException or HttpRequestException or
                                      OperationCanceledException or InvalidDataException or JsonException)
        {
            if (!token.IsCancellationRequested) failure("The server could not load Quick play.");
        }
        finally
        {
            if (ReferenceEquals(active, current)) active = null;
        }
    }

    public void Dispose()
    {
        active?.Cancel();
        active = null;
    }
}

/// <summary>One group of chosen artists with its own share of new songs. Batches are mixed into one queue.</summary>
public sealed class QuickPlayBatch(int number)
{
    public const int MaxBatches = 4;
    public int Number { get; } = number;
    public List<string> Artists { get; } = [];
    public int Share { get; set; } = 30;
}
public sealed record QuickPlayStyle(string Genre, double Share);
public sealed record QuickPlayCounts(int Known, int New);
public sealed record QuickPlayReply(List<MusicTrack> Results, int Total, List<QuickPlayStyle> Style, QuickPlayCounts Counts,
    bool Complete = true, bool Pending = false);
internal sealed record QuickPlayArtist(string Name);
internal sealed record QuickPlayChoices(List<QuickPlayArtist> Artists,
    [property: JsonPropertyName("close_artists")] List<QuickPlayArtist> CloseArtists);
internal sealed record QuickPlayIndexArtists(List<QuickPlayArtist> Results);
public sealed record QuickPlayLibraryResults(List<MusicTrack> Results);
public sealed record QuickPlayPick(string Id, string Title, MusicTrack? Cover, bool New);

/// <summary>What Quick play hands the player: the first songs and the feed that keeps the queue going.</summary>
public sealed record QuickPlayLaunch(List<MusicTrack> Tracks, QuickPlayFeed Feed);
