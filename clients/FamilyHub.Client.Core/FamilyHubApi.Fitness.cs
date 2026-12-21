using System.Text.Json;
using System.Text.Json.Serialization;

namespace FamilyHub.Client.Core;

/// <summary>A saved fitness result as the server returns it. Data holds the fields for its kind ("beep" or "weighin").</summary>
public sealed record FitnessEntry(
    [property: JsonPropertyName("id")] string Id,
    [property: JsonPropertyName("kind")] string Kind,
    [property: JsonPropertyName("at")] long At,
    [property: JsonPropertyName("data")] JsonElement Data,
    [property: JsonPropertyName("author")] string? Author = null)
{
    public DateTimeOffset When => DateTimeOffset.FromUnixTimeSeconds(At);

    /// <summary>"7.3" style label for a beep-test attempt: level 7, three shuttles finished.</summary>

    public BeepAttempt ToBeepAttempt(string profile) => new(When, profile, Data.GetProperty("level").GetInt32(), Data.GetProperty("shuttle").GetInt32(),
        Data.GetProperty("total_shuttles").GetInt32(), Data.GetProperty("distance_m").GetDouble(), Enum.Parse<BeepStop>(Data.GetProperty("stopped_by").GetString()!),
        Data.GetProperty("last_speed_kmh").GetDouble(), Data.GetProperty("start_kmh").GetDouble(), Data.GetProperty("step_kmh").GetDouble(), Data.GetProperty("ceiling_level").GetInt32());

    public int Rung => Data.TryGetProperty("rung", out var rung) ? rung.GetInt32() : 0;

    public string BeepLabel => $"{Data.GetProperty("level").GetInt32()}.{Data.GetProperty("shuttle").GetInt32()}";
}

public sealed record FitnessEntries([property: JsonPropertyName("entries")] IReadOnlyList<FitnessEntry> Entries);

public sealed partial class FamilyHubApi
{
    public async Task<IReadOnlyList<FitnessEntry>> GetFitnessAsync(string? kind = null, CancellationToken cancellationToken = default) =>
        (await RequestJsonAsync<FitnessEntries>(HttpMethod.Get, "/api/fitness" + (kind is null ? "" : "?kind=" + Uri.EscapeDataString(kind)), cancellationToken: cancellationToken)).Entries;

    /// <summary>Saves or replaces a result. The same id sent twice stays one result, so a retry is safe.</summary>
    public Task SaveFitnessAsync(PendingFitness entry, CancellationToken cancellationToken = default) =>
        RequestJsonAsync<JsonElement>(HttpMethod.Put, "/api/fitness/" + entry.Id,
            new { kind = entry.Kind, at = entry.At, data = JsonSerializer.Deserialize<JsonElement>(entry.DataJson) }, cancellationToken);

    /// <summary>Every family member's saved treadmill patterns, newest first, each with its author.</summary>
    public async Task<IReadOnlyList<FitnessEntry>> GetSharedProgramsAsync(CancellationToken cancellationToken = default) =>
        (await RequestJsonAsync<FitnessEntries>(HttpMethod.Get, "/api/fitness/shared/programs", cancellationToken: cancellationToken)).Entries;

    public async Task<IReadOnlyList<FitnessEntry>> GetFitnessFamilyAsync(CancellationToken cancellationToken = default) =>
        (await RequestJsonAsync<FitnessEntries>(HttpMethod.Get, "/api/fitness/shared/workouts", cancellationToken: cancellationToken)).Entries;

    public Task SaveFitnessPlaceAsync(PendingFitness entry, long revision, CancellationToken cancellationToken = default) =>
        RequestJsonAsync<JsonElement>(HttpMethod.Put, "/api/fitness/shared/places/" + entry.Id,
            new { at = entry.At, expected_at = revision, data = JsonSerializer.Deserialize<JsonElement>(entry.DataJson) }, cancellationToken);

    /// <summary>Everyone's result for one board of a game ("shapes" or "topple"), each with its author. Empty until this profile has solved the board too.</summary>
    public async Task<IReadOnlyList<FitnessEntry>> GetSharedBoardAsync(string game, string id, CancellationToken cancellationToken = default) =>
        (await RequestJsonAsync<FitnessEntries>(HttpMethod.Get, "/api/fitness/shared/" + game + "/" + id, cancellationToken: cancellationToken)).Entries;

    public Task DeleteFitnessAsync(string id, CancellationToken cancellationToken = default) =>
        RequestJsonAsync<JsonElement>(HttpMethod.Delete, "/api/fitness/" + id, cancellationToken: cancellationToken);
}
