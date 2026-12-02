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

public sealed record QuickPlayFilters(string[] Genres, string[] Languages, int[]? Era)
{
    public bool HasGenre(string genre) => Genres.Any(label => GenreNames.Key(label) == GenreNames.Key(genre));

    public QuickPlayFilters ToggleGenre(string genre)
    {
        if (HasGenre(genre))
            return this with { Genres = Genres.Where(label => GenreNames.Key(label) != GenreNames.Key(genre)).ToArray() };
        return Genres.Length < 20 ? this with { Genres = [.. Genres, genre] } : this;
    }
}
public sealed record QuickPlayStyle(string Genre, double Share);
public sealed record QuickPlayCounts(int Known, int New);
public sealed record QuickPlayReply(List<MusicTrack> Results, int Total, List<QuickPlayStyle> Style, QuickPlayCounts Counts,
    bool Complete = true, bool Pending = false);
internal sealed record QuickPlayArtist(string Name);
internal sealed record QuickPlayChoices(List<QuickPlayArtist> Artists,
    [property: JsonPropertyName("close_artists")] List<QuickPlayArtist> CloseArtists, string[]? Languages = null);
public sealed record QuickPlayLibraryResults(List<MusicTrack> Results);
public sealed record QuickPlayPick(string Id, string Title, MusicTrack? Cover, bool New);
