using System.Net;
using System.Net.Http.Json;
using Microsoft.AspNetCore.WebUtilities;

internal static class LeaderboardFixture
{
    private static readonly (string Id, string Name)[] Profiles = [("fixture", "Alex"), ("june", "June"), ("sam", "Sam"), ("kit", "Kit"), ("robin", "Robin")];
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
                ("hard_won", "games", true)],
            "sudoku" => [("solved", "puzzles", true), ("best_seconds", "seconds", false), ("longest_streak", "days", true), ("hard_seconds", "seconds", false)],
            "topple" => [("fewest_moves", "puzzles", true), ("solved", "puzzles", true), ("longest_streak", "days", true)],
            "shapes" => [("hard_seconds", "seconds", false), ("solved", "puzzles", true)],
            "wordfamilies" => [("flawless", "puzzles", true), ("solved", "puzzles", true)],
            "all" => [("gold", "places", true)],
            "music" => [("listening_seconds", "seconds", true), ("plays", "count", true)],
            "movies" => [("minutes_watched", "minutes", true)],
            "records" => [("records_held", "count", true)],
            _ => []
        };
        if (scale == 0 || stats.Length == 0) return new(HttpStatusCode.BadRequest);

        var sort = query.TryGetValue("sort", out var requestedSort) ? requestedSort.ToString() : "";
        if (sort.Length == 0) sort = stats[0].Id;
        var selected = Array.FindIndex(stats, stat => stat.Id == sort );
        if (selected < 0) return new(HttpStatusCode.BadRequest);
        var privateToday = category == "wordle" && period == "today" && scenario is ("leaderboard-hidden" or "wordle-partial");
        var empty = scenario == "leaderboard-empty" && period == "today";
        var movieDetails = scenario != "leaderboard-movie-minutes";
        object Held(int holder, object value, string day, object? detail = null, (int Holder, object Value)? next = null) => new
        {
            holder = holder < 0 ? new HolderData(null, "Family") : Holder(holder), value, day, detail,
            next = next is { } second ? new { holder = Holder(second.Holder), value = second.Value } : null
        };
        (string Id, string Category, object Held)[] entries =
        [
            ("wordle-luckiest", "wordle", Held(1, 10657, "2026-11-30", new { word = "crane", guesses = 1 }, (0, 154))),
            ("wordle-streak", "wordle", Held(0, 19, "2026-11-28", new { start = "2026-11-10" }, (3, 15))),
            ("wordle-fastest", "wordle", Held(2, 11200, "2026-11-20", new { word = "plumb", guesses = 3 }, (1, 14300))),
            ("wordle-fewest-guesses", "wordle", Held(1, 1, "2026-11-08", new { word = "slate", guesses = 1 }, (0, 1))),
            ("movies-day", "movies", Held(1, 152, "2026-11-10", new { films = new[] { "Harbor Lights", "Quiet Harbour" } }, (4, 97))),
            ("family-day", "music", Held(-1, 41000, "2026-11-05", new { song = "Afterglow", artist = "June Echo" })),
            ("personal-day", "music", Held(3, 22200, "2026-11-04", new { song = "Station Lights", artist = "North Atlas" }, (0, 18000))),
            ("family-streak", "music", Held(-1, 63, "2026-11-29", new { start = "2026-09-28" })),
            ("listening-streak", "music", Held(3, 24, "2026-10-29", new { start = "2026-10-06" }, (0, 20))),
            ("sudoku-hard", "sudoku", Held(0, 412000, "2026-11-19", null, (2, 503000))),
            ("shapes-hard", "shapes", Held(4, 125000, "2026-11-18")),
            ("topple-longest", "topple", Held(1, 23, "2026-11-17", null, (3, 21))),
            ("wordfamilies-flawless", "wordfamilies", Held(2, 38000, "2026-11-16", null, (0, 41000)))
        ];
        var records = entries.Select(entry => new { id = entry.Id, title_key = entry.Id, category = entry.Category, period = entry.Held, all_time = entry.Held }).ToArray();

        Dictionary<string, object?> Values(int i)
        {
            // Alex and Sam share a place in hard mode wins, and Robin has only just begun.
            Dictionary<string, object?> row = category switch
            {
                "wordle" => new() { ["win_rate"] = 96 - i * 11, ["longest_streak"] = Math.Max(1, scale + i - 2), ["avg_guesses"] = 3.8 - i * .4,
                    ["hard_won"] = new[] { scale + 4, scale + 1, scale + 4, scale, 1 }[i], ["hard_played"] = scale + 6 - i, ["favourite_word"] = new[] { "crane", "slate", "grate", "trace", "stone" }[i] },
                "sudoku" => new() { ["solved"] = new[] { 21, 15, 9, 24, 1 }[i], ["best_seconds"] = 184 + i * 37, ["longest_streak"] = 6 - i, ["hard_seconds"] = i == 4 ? null : 412 + i * 91 },
                "topple" => new() { ["fewest_moves"] = new[] { 5, 11, 3, 8, 0 }[i], ["solved"] = 14 - i, ["longest_streak"] = 5 - i },
                "shapes" => new() { ["hard_seconds"] = i == 4 ? null : 125 + i * 64, ["solved"] = 12 - i },
                "wordfamilies" => new() { ["flawless"] = new[] { 7, 9, 4, 7, 2 }[i], ["solved"] = 12 - i },
                "music" => new() { ["listening_seconds"] = scale * (1900 - i * 390), ["plays"] = scale * (23 - i * 4), ["favourite_genre"] = new[] { "Indie rock", "Ambient", "Jazz", "Folk", "Pop" }[i],
                    ["most_replayed_song"] = new[] { "Station Lights", "Afterglow", "Sunset Drive", "Northbound", "Low Tide" }[i],
                    ["favourite_artist"] = new[] { "North Atlas", "June Echo", "Glass Harbor", "Silver Current", "Marlow" }[i] },
                "movies" => new() { ["minutes_watched"] = scale * (46 - i * 8), ["most_rewatched_title"] = movieDetails ? new[] { "Harbor Lights", "Turning Point", "Landmarks", "Quiet Harbour", "Overpass" }[i] : null,
                    ["favourite_genre"] = movieDetails ? new[] { "Drama", "Comedy", "Adventure", "Mystery", "Crime" }[i] : null },
                "all" => new() { ["gold"] = new[] { 3, 2, 0, 2, 0 }[i], ["silver"] = new[] { 1, 2, 2, 2, 0 }[i], ["bronze"] = new[] { 2, 1, 2, 1, 1 }[i] },
                _ => new() { ["records_held"] = 5 - i }
            };
            return row.Where(item => item.Value is not null).ToDictionary();
        }

        object Board(string kind, string stat, string unit, bool higher, params (int Person, int Rank, double Value)[] top) => new
        {
            category = kind, stat = new { id = stat, unit, higher_is_better = higher },
            rows = top.Select(place => new { profile_id = Profiles[place.Person].Id, name = Profiles[place.Person].Name, rank = place.Rank, values = new Dictionary<string, double> { [stat] = place.Value } })
        };
        object[] boards = [Board("wordle", "hard_won", "games", true, (0, 1, 29), (2, 1, 29), (1, 3, 26)), Board("sudoku", "solved", "puzzles", true, (3, 1, 24), (0, 2, 21), (1, 3, 15)),
            Board("topple", "fewest_moves", "puzzles", true, (1, 1, 11), (3, 2, 8), (0, 3, 5)), Board("shapes", "hard_seconds", "seconds", false, (0, 1, 125), (1, 2, 189), (2, 3, 253)),
            Board("wordfamilies", "flawless", "puzzles", true, (1, 1, 9), (0, 2, 7), (3, 2, 7)), Board("music", "listening_seconds", "seconds", true, (0, 1, 47500), (1, 2, 37750), (2, 3, 28000)),
            Board("movies", "minutes_watched", "minutes", true, (0, 1, 1150), (1, 2, 950), (2, 3, 750))];

        var ordered = Profiles.Select((profile, i) => (profile, values: Values(i)))
            .OrderBy(item => !item.values.ContainsKey(sort)).ThenBy(item => Convert.ToDouble(item.values.GetValueOrDefault(sort)) * (stats[selected].Higher ? -1 : 1))
            .ThenBy(item => item.profile.Name, StringComparer.OrdinalIgnoreCase)
            .ToArray();
        int? Rank(Dictionary<string, object?> values) => privateToday || !values.TryGetValue(sort, out var own) ? null
            : 1 + ordered.Count(item => item.values.TryGetValue(sort, out var other) && (stats[selected].Higher ? Convert.ToDouble(other) > Convert.ToDouble(own) : Convert.ToDouble(other) < Convert.ToDouble(own)));
        var scores = ordered.Select(item => new { profile_id = item.profile.Id, name = item.profile.Name, rank = Rank(item.values), item.values })
            .Where(item => !privateToday || item.profile_id == "fixture").ToArray();
        var own = scores.First(row => row.profile_id == "fixture");
        var gap = privateToday ? null : stats.Where(stat => own.values.ContainsKey(stat.Id)).ToDictionary(stat => stat.Id,
            stat => Math.Abs(scores.Where(row => row.values.ContainsKey(stat.Id)).Max(row => Convert.ToDouble(row.values[stat.Id]) * (stat.Higher ? 1 : -1))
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
                records = category == "records" && !empty ? records : null,
                boards = category == "all" && !empty ? boards : null
            })
        };
    }

    private static HolderData Holder(int index)
    {
        var (id, name) = Profiles[index];
        return new(id, name);
    }
    private sealed record HolderData(string? profile_id, string name);
}
