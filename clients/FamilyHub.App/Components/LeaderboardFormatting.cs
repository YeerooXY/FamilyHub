using System.Text.Json;
using FamilyHub.App.Services;
using FamilyHub.Client.Core;
using Microsoft.Extensions.Localization;

namespace FamilyHub.App.Components;

internal static class LeaderboardFormatting
{
    public static readonly (string Value, string Label, string Icon)[] Categories =
        [("wordle", "Wordle", "wordle"), ("music", "Music", "music"), ("movies", "Movies", "film"), ("sudoku", "Sudoku", "grid"), ("records", "Records", "trophy")];
    public static readonly (string Value, string Label)[] Periods =
        [("today", "Today"), ("week", "Weekly"), ("month", "Monthly"), ("all", "All time")];

    public static string StatLabel(string id) => id switch
    {
        "win_rate" => "Win rate",
        "longest_streak" => "Longest streak",
        "avg_guesses" => "Average guesses",
        "hard_played" => "Hard mode games",
        "hard_won" or "hard_mode" => "Hard mode wins",
        "solved" => "Puzzles solved",
        "best_seconds" => "Best time",
        "daily_solved" => "Daily puzzles",
        "favourite_word" => "Favourite word",
        "listening_time" or "time_listened" or "listening_seconds" or "seconds" => "Listening time",
        "plays" or "qualified_plays" => "Plays",
        "favourite_genre" => "Favourite genre",
        "most_replayed_song" => "Most replayed song",
        "favourite_artist" => "Favourite artist",
        "minutes_watched" or "watch_minutes" or "watch_seconds" => "Minutes watched",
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
        var formatted = number.ToString("0.##", language.Culture);
        return unit switch
        {
            "percent" or "%" => l["{0}%", formatted].Value,
            "percentage_points" => l["{0} pp", formatted].Value,
            "minutes" or "minute" or "min" => l["{0} min", formatted].Value,
            "seconds" or "second" or "s" => StatsFormatting.Duration(l, number),
            "milliseconds" or "ms" => l["{0} s", (number / 1000).ToString("0.##", language.Culture)].Value,
            "days" or "day" => l[number == 1 ? "{0} day" : "{0} days", formatted].Value,
            "words" => l["{0} words still possible", number.ToString("N0", language.Culture)].Value,
            _ => formatted
        };
    }

    public static bool ShowStat(string category, LeaderboardRow row, LeaderboardStat stat)
    {
        if (category != "movies") return true;
        var value = row.Values.GetValueOrDefault(stat.Id);
        return value.ValueKind == JsonValueKind.Number ||
               value.ValueKind == JsonValueKind.String && !string.IsNullOrWhiteSpace(value.GetString());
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
        "movies-biggest-day" or "movies-most-minutes" => "Most minutes watched in one day",
        _ => string.IsNullOrWhiteSpace(record.TitleKey) ? StatsFormatting.Label(record.Id) : record.TitleKey
    };

    public static string? RecordUnit(string id) => id switch
    {
        "family-day" or "busiest-family-day" or "personal-day" or "biggest-solo-day" or "week-listener"
            or "top-listener" or "top-listener-week" or "first-day" => "seconds",
        "family-streak" or "longest-family-streak" or "listening-streak" or "longest-listening-streak" or "wordle-streak" => "days",
        var record when record.StartsWith("streak-", StringComparison.Ordinal) => "days",
        "wordle-fastest" or "wordle-fastest-win" => "milliseconds",
        "movies-biggest-day" or "movies-most-minutes" => "minutes",
        "first-listening-day" => "date",
        "wordle-luckiest" => "words",
        _ => null
    };
}
