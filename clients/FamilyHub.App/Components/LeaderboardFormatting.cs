using System.Text.Json;
using FamilyHub.App.Services;
using FamilyHub.Client.Core;
using Microsoft.Extensions.Localization;

namespace FamilyHub.App.Components;

internal static class LeaderboardFormatting
{
    public static readonly (string Value, string Label)[] Categories =
        [("all", "All"), ("records", "Records"), ("wordle", "Wordle"), ("sudoku", "Sudoku"), ("topple", "Topple"), ("shapes", "Shapes"),
         ("wordfamilies", "Word Families"), ("music", "Music"), ("movies", "Movies")];
    public static readonly (string Value, string Label)[] Periods =
        [("today", "Today"), ("week", "This week"), ("month", "This month"), ("all", "All time")];

    public static string CategoryLabel(string id) => Categories.FirstOrDefault(category => category.Value == id).Label ?? StatsFormatting.Label(id);

    /// <summary>The distance between two scores. From a minute up it is rounded to tenths of a minute or an hour, so it fits beside the name.</summary>
    public static string Gap(IStringLocalizer l, AppStrings language, double difference, LeaderboardStat stat)
    {
        var seconds = stat.Unit == "minutes" ? difference * 60 : stat.Unit == "seconds" ? difference : 0;
        return seconds >= 3600 ? l["{0} h", (seconds / 3600).ToString("0.#", language.Culture)].Value
            : seconds >= 60 ? l["{0} min", (seconds / 60).ToString("0.#", language.Culture)].Value
            : NumberValue(l, language, difference, stat.Unit == "percent" ? "percentage_points" : Unit(stat));
    }

    /// <summary>The statistic each board opens with, the same one that decides its places on the first page (BOARDS on the server).</summary>
    public static string? DefaultStat(string category) => category switch
    {
        "wordle" => "hard_won",
        "sudoku" => "solved",
        "topple" => "fewest_moves",
        "shapes" => "hard_seconds",
        "wordfamilies" => "flawless",
        _ => null
    };

    // Times of a solved board keep their seconds. Listening and watching read well in minutes.
    public static string Unit(LeaderboardStat stat) => stat.Id is "best_seconds" or "hard_seconds" ? "time" : stat.Unit;

    public static string StatLabel(string id) => id switch
    {
        "win_rate" => "Win rate",
        "longest_streak" => "Longest streak",
        "avg_guesses" => "Average guesses",
        "hard_played" => "Hard mode games",
        "hard_won" or "hard_mode" => "Hard mode wins",
        "solved" => "Puzzles solved",
        "best_seconds" => "Best time",
        "hard_solved" => "Hard boards solved",
        "hard_seconds" => "Fastest hard board",
        "fewest_moves" => "Fewest moves found",
        "flawless" => "Flawless wins",
        "daily_solved" => "Daily puzzles",
        "favourite_word" => "Favourite word",
        "listening_time" or "time_listened" or "listening_seconds" or "seconds" => "Listening time",
        "plays" or "qualified_plays" => "Plays",
        "favourite_genre" => "Favourite genre",
        "most_replayed_song" => "Most replayed song",
        "favourite_artist" => "Favourite artist",
        "minutes_watched" or "watch_minutes" or "watch_seconds" => "Time watched",
        "most_rewatched_title" => "Most rewatched title",
        "records_held" or "record_count" or "records" => "Records held",
        _ => StatsFormatting.Label(id)
    };

    public static ListenerProfile Profile(MusicSession session, string id, string name) =>
        session.Profiles.FirstOrDefault(profile => profile.Id == id) ?? new ListenerProfile { Id = id, Name = name };

    public static double? Number(JsonElement value) =>
        value.ValueKind == JsonValueKind.Number && value.TryGetDouble(out var number) && double.IsFinite(number) ? number : null;

    public static string Value(IStringLocalizer l, AppStrings language, JsonElement value, string? unit = null)
    {
        if (value.ValueKind == JsonValueKind.String)
            return unit is "day" or "date" ? StatsFormatting.ExactDay(language, value.GetString()!) : value.GetString()!;
        return Number(value) is { } number ? NumberValue(l, language, number, unit) : "—";
    }

    public static string NumberValue(IStringLocalizer l, AppStrings language, double number, string? unit)
    {
        var formatted = number.ToString("#,0.##", language.Culture);
        return unit switch
        {
            "percent" or "%" => l["{0}%", formatted].Value,
            "percentage_points" => l["{0} pp", formatted].Value,
            "minutes" or "minute" or "min" => StatsFormatting.Duration(l, number * 60),
            "time" => StatsFormatting.ExactDuration(l, number),
            "seconds" or "second" or "s" => StatsFormatting.Duration(l, number),
            "milliseconds" or "ms" when number >= 60_000 => StatsFormatting.ExactDuration(l, number / 1000),
            "milliseconds" or "ms" => l["{0} s", (number / 1000).ToString("0.##", language.Culture)].Value,
            "days" or "day" => l[number == 1 ? "{0} day" : "{0} days", formatted].Value,
            "moves" => l["{0} moves", formatted].Value,
            "guesses_of_win" => l[number == 1 ? "{0} guess" : "{0} guesses", formatted].Value,
            "words" => l["{0} words still possible", number.ToString("N0", language.Culture)].Value,
            _ => formatted
        };
    }

    public static string RecordTitle(LeaderboardRecord record) => record.Id switch
    {
        "family-day" or "busiest-family-day" => "Busiest family day",
        "personal-day" or "biggest-solo-day" => "Biggest solo day",
        "family-streak" or "longest-family-streak" => "Longest family streak",
        "listening-streak" or "longest-listening-streak" => "Longest listening streak",
        var id when id.StartsWith("streak-", StringComparison.Ordinal) => "Longest listening streak",
        "first-day" or "first-listening-day" => "First recorded listening day",
        "week-listener" or "top-listener" or "top-listener-week" => "Top listener this week",
        "wordle-streak" => "Longest Wordle streak",
        "wordle-fastest" or "wordle-fastest-win" => "Fastest Wordle win",
        "wordle-fewest-guesses" => "Fewest guesses in a Wordle win",
        "wordle-luckiest" => "Luckiest Wordle win",
        "sudoku-hard" => "Fastest hard Sudoku",
        "shapes-hard" => "Fastest hard Shapes board",
        "topple-longest" => "Longest Topple board in the fewest moves",
        "wordfamilies-flawless" => "Fastest Word Families without a mistake",
        "movies-day" or "movies-biggest-day" or "movies-most-minutes" => "Longest film day",
        _ => string.IsNullOrWhiteSpace(record.TitleKey) ? StatsFormatting.Label(record.Id) : record.TitleKey
    };

    public static string? RecordUnit(string id) => id switch
    {
        "family-day" or "busiest-family-day" or "personal-day" or "biggest-solo-day" or "week-listener"
            or "top-listener" or "top-listener-week" or "first-day" => "seconds",
        "family-streak" or "longest-family-streak" or "listening-streak" or "longest-listening-streak" or "wordle-streak" => "days",
        var record when record.StartsWith("streak-", StringComparison.Ordinal) => "days",
        "wordle-fastest" or "wordle-fastest-win" or "sudoku-hard" or "shapes-hard" or "wordfamilies-flawless" => "milliseconds",
        "wordle-fewest-guesses" => "guesses_of_win",
        "topple-longest" => "moves",
        "movies-day" or "movies-biggest-day" or "movies-most-minutes" => "minutes",
        "first-listening-day" => "date",
        "wordle-luckiest" => "words",
        _ => null
    };
}
