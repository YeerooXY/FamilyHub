using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using FamilyHub.Client.Core;

namespace FamilyHub.App.Services;

internal sealed class ScreenDataCache(string directory) : IScreenDataCache
{
    internal const string Discovery = "discovery";
    internal const string HomeRadio = "home-radio";
    private const string Choices = "quickplay";
    private const string Leaderboard = "leaderboard";
    private const string Wordle = "wordle";
    private const string Movies = "movies";
    private const int MaxBytes = 512 * 1024;
    private const string MovieFields = "Overview,Genres,ProviderIds,DateCreated,MediaStreams";
    private readonly object gate = new();
    private readonly Dictionary<string, Snapshot?> entries = [];
    private long revision;

    private sealed record Snapshot(DateTimeOffset SavedAt, JsonElement Data);

    public long Revision { get { lock (gate) return revision; } }

    public string? Key(HttpMethod method, string path, object? body)
    {
        if (method == HttpMethod.Get)
            return path switch
            {
                "/api/quickplay/choices" => Choices,
                "/api/activity/stats" => Leaderboard,
                "/api/wordle/stats" => Wordle,
                _ => null
            };
        if (method != HttpMethod.Post || path != "/api/movies/library" || body is null) return null;
        var request = JsonSerializer.SerializeToElement(body, FamilyHubApi.JsonOptions);
        if (request.ValueKind != JsonValueKind.Object
            || request.TryGetProperty("payload", out var payload) && payload.ValueKind != JsonValueKind.Null
            || !request.TryGetProperty("path", out var route) || route.ValueKind != JsonValueKind.String
            || route.GetString() is not ("Items" or "UserItems/Resume" or "Shows/NextUp" or "Genres")
            || !request.TryGetProperty("query", out var queryValue) || queryValue.ValueKind != JsonValueKind.String
            || queryValue.GetString() is not { Length: <= 1200 } query)
            return null;
        var parameters = query.Split('&').Select(pair => pair.Split('=', 2)).Where(pair => pair.Length == 2)
            .ToLookup(pair => pair[0], pair => Uri.UnescapeDataString(pair[1]));
        var titleTypes = parameters["includeItemTypes"].FirstOrDefault();
        if (parameters.Contains("searchTerm") || parameters.Contains("genres") || parameters.Contains("parentId")
            || parameters["startIndex"].FirstOrDefault() is not (null or "0")
            || route.GetString() != "Genres" && parameters["fields"].FirstOrDefault() != MovieFields
            || route.GetString() == "Items" && titleTypes is not ("Movie" or "Series" or "Movie,Series" or "BoxSet" or "Episode"))
            return null;
        return Movies + "-" + Convert.ToHexString(SHA256.HashData(Encoding.UTF8.GetBytes(route.GetString() + "?" + query)));
    }

    public bool TryRead<T>(string key, out T value, bool allowStale = false)
    {
        value = default!;
        lock (gate)
        {
            if (!entries.TryGetValue(key, out var snapshot))
            {
                snapshot = null;
                try
                {
                    var file = new FileInfo(PathFor(key));
                    if (file.Exists && file.Length <= MaxBytes)
                        snapshot = JsonSerializer.Deserialize<Snapshot>(File.ReadAllBytes(file.FullName), FamilyHubApi.JsonOptions);
                }
                catch (Exception error) when (error is IOException or UnauthorizedAccessException or JsonException) { }
                Remember(key, snapshot);
            }
            if (snapshot is null) return false;
            var age = DateTimeOffset.UtcNow - snapshot.SavedAt;
            if (!allowStale && (age < TimeSpan.Zero || age >= Freshness(key))) return false;
            try
            {
                if (snapshot.Data.Deserialize<T>(FamilyHubApi.JsonOptions) is not { } result) return false;
                value = result;
                return true;
            }
            catch (Exception error) when (error is JsonException or InvalidOperationException) { return false; }
        }
    }

    private static TimeSpan Freshness(string key) => TimeSpan.FromSeconds(key switch
    {
        Leaderboard or Wordle => 15,
        Discovery => 60,
        _ => 30
    });

    public void Store<T>(string key, T value, long expectedRevision)
    {
        // ServerStats already retries snapshots. Caching one as fresh would cause those retries to read the same data.
        if (value is ServerStatistics { SnapshotAgeSeconds: > 1 }) return;
        if (key.StartsWith(Movies, StringComparison.Ordinal)
            && value is JsonElement element && (element.ValueKind != JsonValueKind.Object || !element.TryGetProperty("result", out _))) return;
        var snapshot = new Snapshot(DateTimeOffset.UtcNow, JsonSerializer.SerializeToElement(value, FamilyHubApi.JsonOptions));
        var bytes = JsonSerializer.SerializeToUtf8Bytes(snapshot, FamilyHubApi.JsonOptions);
        lock (gate)
        {
            if (revision != expectedRevision) return;
            var file = PathFor(key);
            try
            {
                if (bytes.Length > MaxBytes)
                {
                    Remember(key, null);
                    File.Delete(file);
                    return;
                }
                Remember(key, snapshot);
                File.WriteAllBytes(file + ".tmp", bytes);
                File.Move(file + ".tmp", file, true);
                if (key.StartsWith(Movies, StringComparison.Ordinal))
                    foreach (var old in new DirectoryInfo(directory).EnumerateFiles("screen-movies-*.json")
                        .OrderByDescending(entry => entry.LastWriteTimeUtc).Skip(12))
                        old.Delete();
            }
            catch (Exception error) when (error is IOException or UnauthorizedAccessException) { }
        }
    }

    public void Written(HttpMethod method, string path, object? body)
    {
        if (method == HttpMethod.Get || method == HttpMethod.Head) return;
        if (path == "/api/movies/library" && body is not null)
        {
            var request = JsonSerializer.SerializeToElement(body, FamilyHubApi.JsonOptions);
            if (request.ValueKind != JsonValueKind.Object || !request.TryGetProperty("path", out var pathValue)
                || pathValue.ValueKind != JsonValueKind.String) return;
            var route = pathValue.GetString();
            if (route is "Sessions/Playing" or "Sessions/Playing/Progress" or "MediaUsage") return;
            if (request.TryGetProperty("payload", out var payload) && payload.ValueKind != JsonValueKind.Null)
                Invalidate(Movies, Leaderboard);
            return;
        }
        if (path.StartsWith("/api/discovery/", StringComparison.Ordinal)) Invalidate(Discovery);
        else if (path is "/api/listening/events" or "/api/listening/history")
            Invalidate(Choices, Leaderboard, Discovery, HomeRadio);
        else if (path.StartsWith("/api/wordle/", StringComparison.Ordinal) && path is not "/api/wordle/activity")
            Invalidate(Wordle, Leaderboard);
        else if (path.StartsWith("/api/library/", StringComparison.Ordinal) || path.StartsWith("/api/catalogue/", StringComparison.Ordinal))
            Invalidate(Choices, Discovery, HomeRadio);
    }

    private void Invalidate(params string[] resources)
    {
        lock (gate)
        {
            revision++;
            foreach (var resource in resources)
            {
                foreach (var key in entries.Keys.Where(key => key == resource || key.StartsWith(resource + "-", StringComparison.Ordinal)).ToArray())
                    entries[key] = null;
                try
                {
                    if (resource == Movies)
                    {
                        foreach (var file in Directory.EnumerateFiles(directory, "screen-movies-*.json")) File.Delete(file);
                    }
                    else File.Delete(PathFor(resource));
                }
                catch (Exception error) when (error is IOException or UnauthorizedAccessException) { }
            }
        }
    }

    private void Remember(string key, Snapshot? snapshot)
    {
        if (entries.Count == 24 && !entries.ContainsKey(key)) entries.Remove(entries.Keys.First());
        entries[key] = snapshot;
    }

    private string PathFor(string key) => Path.Combine(directory, "screen-" + key + ".json");
}
