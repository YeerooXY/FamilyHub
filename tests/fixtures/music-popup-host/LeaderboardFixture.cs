using System.Net;
using System.Net.Http.Json;
using Microsoft.AspNetCore.WebUtilities;

internal static class LeaderboardFixture
{
    private static readonly (string Id, string Name)[] Profiles = [("fixture", "Alex"), ("june", "June"), ("sam", "Sam"), ("kit", "Kit")];
    private static readonly string[] Days = ["2026-12-01", "2026-11-29", "2026-11-22", "2026-10-25"];

    public static async Task<HttpResponseMessage> Reply(Uri uri, string scenario, bool outage, CancellationToken token)
    {
        if (outage || scenario == "leaderboard-error")
            return new(HttpStatusCode.ServiceUnavailable) { Content = JsonContent.Create(new { error = "Fixture unavailable" }) };

        var query = QueryHelpers.ParseQuery(uri.Query);
        var category = query["category"].ToString();
        var period = query["period"].ToString();
        if (scenario == "leaderboard-slow" && category == "music")
            await Task.Delay(TimeSpan.FromSeconds(1), token);
        var scale = period switch { "today" => 1, "week" => 3, "month" => 8, "all" => 25, _ => 0 };
        (string Id, string Unit, bool Higher)[] stats = category switch
        {
            "wordle" => [("win_rate", "percent", true), ("longest_streak", "days", true), ("avg_guesses", "guesses", false),
                ("hard_played", "count", true), ("hard_won", "count", true), ("favourite_word", "text", false)],
            "music" => [("listening_seconds", "seconds", true), ("plays", "count", true), ("favourite_genre", "text", false),
                ("most_replayed_song", "text", false), ("favourite_artist", "text", false)],
            "movies" => [("minutes_watched", "minutes", true), ("most_rewatched_title", "text", false), ("favourite_genre", "text", false)],
            "records" => [("records_held", "count", true)],
            _ => []
        };
        if (scale == 0 || stats.Length == 0) return new(HttpStatusCode.BadRequest);

        var sort = query.TryGetValue("sort", out var requestedSort) ? requestedSort.ToString() : "";
        if (sort.Length == 0) sort = stats[0].Id;
        var selected = Array.FindIndex(stats, stat => stat.Id == sort && stat.Unit != "text");
        if (selected < 0) return new(HttpStatusCode.BadRequest);
        var privateToday = category == "wordle" && period == "today" && scenario is ("leaderboard-hidden" or "wordle-partial");
        var empty = scenario == "leaderboard-empty" && period == "today";
        var movieDetails = scenario != "leaderboard-movie-minutes";
        var entries = new[]
        {
            ("busiest-family-day", "Busiest family day", "music", 0, 2, 7200, "seconds"),
            ("biggest-solo-day", "Biggest solo day", "music", 1, 0, 3600, "seconds"),
            ("family-streak", "Longest family streak", "music", 2, 1, 5, "days"),
            ("listening-streak", "Longest listening streak", "music", 1, 1, 3, "days"),
            ("first-listening-day", "First recorded listening day", "music", 0, 0, 0, "date"),
            ("top-listener-week", "Top listener this week", "music", 1, 1, 4200, "seconds"),
            ("wordle-streak", "Longest Wordle streak", "wordle", 0, 1, 6, "days"),
            ("wordle-fastest-win", "Fastest Wordle win", "wordle", 0, 2, 11200, "milliseconds"),
            ("wordle-fewest-guesses", "Fewest guesses in a Wordle win", "wordle", 2, 1, 2, "count"),
            ("movies-most-minutes", "Most minutes watched in one day", "movies", 1, 0, 130, "minutes")
        };
        var records = entries.Select((entry, index) =>
        {
            var (id, title, mode, current, best, value, unit) = entry;
            object Value(int count, string day) => unit == "date" ? day : count;
            var day = Days[(index + (period == "today" ? 0 : 1)) % (period == "today" ? 1 : Days.Length)];
            var bestDay = Days[(index + 2) % Days.Length];
            var periodHolding = new { holder = Holder(current), value = Value(value, day), day, unit };
            var allTime = new { holder = Holder(best), value = Value(value + (unit is "seconds" or "minutes" or "days" ? scale : 0), bestDay), day = bestDay, unit };
            return new { id, title_key = title, category = mode, period = period == "all" ? allTime : periodHolding, all_time = allTime };
        }).ToArray();

        Dictionary<string, object?> Values(int i)
        {
            object?[] values = category switch
            {
                "wordle" => [96 - i * 11, Math.Max(1, scale + i - 2), 3.8 - i * .4, scale + 3 - i / 2, scale + (i % 3), new[] { "crane", "slate", "grate", "trace" }[i]],
                "music" => [scale * (1900 - i * 210), scale * (23 - i * 4), new[] { "Indie rock", "Ambient", "Jazz", "Folk" }[i],
                    new[] { "Station Lights", "Afterglow", "Sunset Drive", "Northbound" }[i],
                    new[] { "North Atlas", "June Echo", "Glass Harbor", "Silver Current" }[i]],
                "movies" => [scale * (46 - i * 8), movieDetails ? new[] { "Harbor Lights", "Turning Point", "Landmarks", "Quiet Harbour" }[i] : null,
                    movieDetails ? new[] { "Drama", "Comedy", "Adventure", "Mystery" }[i] : null],
                _ => [records.Count(record => record.period.holder.profile_id == Profiles[i].Id)]
            };
            return stats.Select((stat, index) => (stat.Id, Value: values[index])).ToDictionary(item => item.Id, item => item.Value);
        }

        var scores = Profiles.Select((profile, i) => (profile, values: Values(i)))
            .OrderBy(item => Convert.ToDouble(item.values[sort]) * (stats[selected].Higher ? -1 : 1))
            .ThenBy(item => item.profile.Name, StringComparer.OrdinalIgnoreCase)
            .Select((item, index) => new { profile_id = item.profile.Id, name = item.profile.Name, rank = privateToday ? (int?)null : index + 1, item.values })
            .Where(item => !privateToday || item.profile_id == "fixture").ToArray();
        var own = scores.First(row => row.profile_id == "fixture");
        var gap = privateToday ? null : stats.Where(stat => stat.Unit != "text" && own.values[stat.Id] is not null).ToDictionary(stat => stat.Id,
            stat => Math.Abs(scores.Max(row => Convert.ToDouble(row.values[stat.Id]) * (stat.Higher ? 1 : -1))
                             - Convert.ToDouble(own.values[stat.Id]) * (stat.Higher ? 1 : -1)));
        string[] notes = category switch
        {
            "music" when period == "all" => ["Music rankings cover the last 12 months."],
            "movies" when !movieDetails => ["Jellyfin details are unavailable. Showing watch time."],
            _ => []
        };
        return new(HttpStatusCode.OK)
        {
            Content = JsonContent.Create(new
            {
                category, period, as_of = Days[0], sort,
                snapshot_age_seconds = scenario == "leaderboard-stale" ? 9 : 0,
                stats = stats.Select(stat => new { id = stat.Id, unit = stat.Unit, higher_is_better = stat.Higher }),
                rows = empty ? [] : scores,
                me = empty || privateToday ? null : new { own.rank, gap },
                hidden = privateToday ? new { reason = "wordle_today_waiting" } : null,
                notes,
                records = category == "records" && !empty ? records : null
            })
        };
    }

    private static HolderData Holder(int index)
    {
        var (id, name) = Profiles[index];
        return new(id, name);
    }
    private sealed record HolderData(string profile_id, string name);
}
