using System.Text.Json;
using System.Text.Json.Serialization;

namespace FamilyHub.Client.Core;

public sealed partial class FamilyHubApi
{
    public Task<LeaderboardResult> GetLeaderboardAsync(string category, string period, string? sort = null,
        CancellationToken cancellationToken = default) => RequestJsonAsync<LeaderboardResult>(HttpMethod.Get,
        $"/api/leaderboard?category={Uri.EscapeDataString(category)}&period={Uri.EscapeDataString(period)}" +
        (sort is null ? "" : "&sort=" + Uri.EscapeDataString(sort)), cancellationToken: cancellationToken);
}

public sealed record LeaderboardResult(string Category, string Period, string Sort,
    [property: JsonPropertyName("as_of")] string AsOf, LeaderboardStat[] Stats, LeaderboardRow[] Rows,
    LeaderboardPersonal? Me, LeaderboardHidden? Hidden, string[] Notes, LeaderboardRecord[]? Records,
    [property: JsonPropertyName("snapshot_age_seconds")] double SnapshotAgeSeconds = 0, LeaderboardBoard[]? Boards = null);

/// <summary>One board of the first page: the statistic that decides it and its top three.</summary>
public sealed record LeaderboardBoard(string Category, LeaderboardStat Stat, LeaderboardRow[] Rows);

public sealed record LeaderboardStat(string Id, string Unit,
    [property: JsonPropertyName("higher_is_better")] bool HigherIsBetter);

public sealed record LeaderboardRow([property: JsonPropertyName("profile_id")] string ProfileId,
    string Name, int? Rank, Dictionary<string, JsonElement> Values);

public sealed record LeaderboardPersonal(int? Rank, Dictionary<string, JsonElement>? Gap);
public sealed record LeaderboardHidden(string Reason);

public sealed record LeaderboardRecord(string Id, [property: JsonPropertyName("title_key")] string TitleKey,
    string Category, LeaderboardHolding? Period, [property: JsonPropertyName("all_time")] LeaderboardHolding? AllTime);

public sealed record LeaderboardHolding(LeaderboardHolder? Holder, JsonElement Value, string? Day, string? Unit,
    LeaderboardDetail? Detail = null, LeaderboardHolding? Next = null);

/// <summary>What a record was: the word, the song, the films or the first day of a streak.</summary>
public sealed record LeaderboardDetail(string? Word = null, int? Guesses = null, string? Song = null, string? Artist = null,
    string[]? Films = null, string? Start = null);

public sealed record LeaderboardHolder([property: JsonPropertyName("profile_id")] string? ProfileId, string Name, string? Id);
