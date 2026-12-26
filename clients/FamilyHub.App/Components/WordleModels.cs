using System.Globalization;
using System.Text.Json;
using System.Text.Json.Serialization;
using FamilyHub.App.Services;
using FamilyHub.Client.Core;
using Microsoft.Extensions.Localization;

namespace FamilyHub.App.Components;

public sealed record Guess(string Word, string[] Marks, long? ActiveMs = null);

public sealed record GuessGrade(string Kind, string? Better);

public sealed record GuessReview(int[] Remaining, string? Outcome,
    [property: JsonPropertyName("final_options")] int? FinalOptions,
    GuessGrade[]? Grades = null,
    [property: JsonPropertyName("guess_times_ms")] long?[]? GuessTimes = null,
    [property: JsonPropertyName("hard_rules")] bool HardRules = false);

public sealed record Puzzle(string Date, string Status, Guess[] Guesses, string? Answer,
    [property: JsonPropertyName("next_reset")] string? NextReset,
    [property: JsonPropertyName("local_solution")] string? LocalSolution = null, FamilyBoard[]? Family = null,
    [property: JsonPropertyName("active_ms")] long? ActiveMs = null, GuessReview? Review = null,
    [property: JsonPropertyName("family_revealed")] bool FamilyRevealed = false, bool Special = false,
    // One first guess for the whole family each day (owner, 13 Dec 2026).
    string? Opener = null,
    // Yesterday's word, kept while it was half guessed at midnight.
    bool Past = false);

public sealed record FamilyBoard(string Id, string Name, string[][] Rows, Guess[]? Guesses,
    [property: JsonPropertyName("active_ms")] long? ActiveMs = null, GuessReview? Review = null,
    [property: JsonPropertyName("finished")] bool Finished = false,
    // A board still being played, shown to someone who has finished: on the puzzle now, and letters typed (12 Dec 2026).
    [property: JsonPropertyName("playing_now")] bool PlayingNow = false,
    [property: JsonPropertyName("draft_count")] int DraftCount = 0,
    // The typed letters themselves, for someone who has finished and is watching (owner, 13 Dec 2026).
    [property: JsonPropertyName("draft")] string Draft = "");

public sealed record FamilySnapshot(string Date, FamilyBoard[] Family,
    [property: JsonPropertyName("family_revealed")] bool FamilyRevealed);

public sealed record PersonalStats(int Played, int Won,
    [property: JsonPropertyName("current_streak")] int CurrentStreak,
    [property: JsonPropertyName("best_streak")] int BestStreak, int[] Distribution);

public sealed record Favorite(string Word, int Count);

public sealed record FamilyStats([property: JsonPropertyName("profile_id")] string? Id, string Name, int Played, int Won,
    [property: JsonPropertyName("favorite_guesses")] Favorite[]? Favorites,
    [property: JsonPropertyName("current_streak")] int CurrentStreak = 0,
    [property: JsonPropertyName("best_streak")] int BestStreak = 0);

public sealed record History(string Date, string Status, int Guesses);

public sealed record TodayTotal(int Completed, int Won, int Members);

public sealed record FamilyTotals(int Played, int Won, TodayTotal? Today, int[]? Distribution);

public sealed record Moment(long Ms, string Date);

public sealed record SlowWord(string Word, long Ms, string Date);

public sealed record MemberInsights(
    [property: JsonPropertyName("win_percent")] int? WinPercent,
    [property: JsonPropertyName("average_guesses")] double? AverageGuesses,
    [property: JsonPropertyName("hard_played")] int HardPlayed,
    [property: JsonPropertyName("hard_won")] int HardWon,
    [property: JsonPropertyName("hard_clear_percent")] int? HardClearPercent,
    [property: JsonPropertyName("average_ms_per_guess")] long? AverageMsPerGuess,
    [property: JsonPropertyName("average_ms_per_game")] long? AverageMsPerGame,
    [property: JsonPropertyName("longest_game")] Moment? LongestGame,
    [property: JsonPropertyName("shortest_game")] Moment? ShortestGame,
    [property: JsonPropertyName("slowest_word")] SlowWord? SlowestWord,
    [property: JsonPropertyName("rounds_won")] int RoundsWon,
    [property: JsonPropertyName("rounds_played")] int RoundsPlayed);

public sealed record FamilyInsight(
    [property: JsonPropertyName("current_streak")] int CurrentStreak,
    [property: JsonPropertyName("best_streak")] int BestStreak, int Rounds);

public sealed record RecapRow(
    [property: JsonPropertyName("profile_id")] string Id, string Name, string Status, int Guesses,
    [property: JsonPropertyName("active_ms")] long? ActiveMs, bool Hard, int Rank, bool Winner);

public sealed record Recap(string Date, string Answer, string[] Missed, RecapRow[] Results);

public sealed record RecapClaim(bool Show);

public sealed record Insights(Dictionary<string, MemberInsights>? Members, FamilyInsight? Family, Recap? Recap);

public sealed record Statistics(PersonalStats Personal, FamilyStats[] Family, History[] History,
    [property: JsonPropertyName("family_totals")] FamilyTotals? FamilyTotals, Insights? Insights = null);

internal static class WordleModels
{
    public static readonly string[] KeyboardRows = ["QWERTYUIOP", "ASDFGHJKL", "ZXCVBNM"];
    public static readonly string[] Marks = ["absent", "present", "correct"];

    public static bool IsPuzzleWord(string? word) => word is { Length: 5 } &&
        word.All(letter => letter is >= 'A' and <= 'Z' or >= 'a' and <= 'z');

    public static bool ValidGuess(Guess? guess) => guess is not null && IsPuzzleWord(guess.Word)
        && guess.Marks is { Length: 5 } marks && marks.All(mark => Array.IndexOf(Marks, mark) >= 0);

    public static bool IsSolved(string[][] rows) => rows.LastOrDefault()?.All(mark => mark == "correct") == true;

    public static string GuessMark(Guess? guess, int column)
    {
        var mark = guess?.Marks.ElementAtOrDefault(column);
        return mark is "correct" or "present" or "absent" ? mark : "";
    }

    public static string[][] BoardRows(FamilyBoard board, string? userId, Puzzle? puzzle) =>
        board.Id == userId && puzzle is not null
            ? puzzle.Guesses.Select(guess => guess.Marks).ToArray()
            : board.Rows;

    public static long? BoardTime(FamilyBoard board, string? userId, Puzzle? puzzle) =>
        board.Id == userId ? puzzle?.ActiveMs ?? board.ActiveMs : board.ActiveMs;

    public static string FormatActiveTime(long duration)
    {
        var seconds = Math.Max(0, duration) / 1000;
        return $"{seconds / 60}:{seconds % 60:00}";
    }

    public static string FormatDay(AppStrings language, string day) =>
        DateOnly.TryParseExact(day, "yyyy-MM-dd", CultureInfo.InvariantCulture, DateTimeStyles.None, out var parsed)
            ? (language.Hungarian ? parsed.ToString("D", language.Culture) : parsed.ToString("dddd, d MMMM", language.Culture))
            : day;

    public static int BarWidth(int count, int[] distribution) =>
        Math.Max(8, 100 * count / Math.Max(1, distribution.DefaultIfEmpty(0).Max()));

    // The date the explanation response carries for a free-play word, which belongs to no day.
    public const string PracticeDate = "practice";

    public static string? GradeName(string? grade) => grade switch
    {
        "legendary" => "Legendary", "brilliant" => "Brilliant", "great" => "Great", "best" => "Best", "excellent" => "Excellent", "good" => "Good",
        "book" => "Book", "inaccuracy" => "Inaccuracy", "mistake" => "Mistake", "blunder" => "Blunder", "miss" => "Miss",
        "dice" => "Dice roll", "unlucky" => "Unlucky", "opener" => "Family word", "bangi" => "Bangi", "donut" => "Donut", "zebra" => "Zebra", "ebony" => "Ebony",
        _ => null
    };

    // The marks and the row pick the text of a badge with more than one reason: Brilliant is a lucky solve or a guess that ruled out
    // almost every word of a long list, and Unlucky is right letters in the wrong order, a last guess that fitted, or a solid choice
    // that left many words.
    public static string GradeExplanation(string grade, IReadOnlyList<string> marks, int row) => grade switch
    {
        "legendary" => "Solved with more than 200 words still possible. One of the luckiest guesses there is.",
        "brilliant" when marks.Any(mark => mark != "correct") => "Many words were still possible, and this guess ruled out almost all of them.",
        "brilliant" => "Solved with 21 to 200 words still possible. A lucky hit.",
        "great" => "Solved with 6 to 20 words still possible.",
        "best" => "Solved with 5 or fewer words still possible.",
        "excellent" => "This guess left very few words: at most 6% of those still possible.",
        "good" => "A solid guess: it left few words, or no other word would have done much better.",
        "unlucky" when !marks.Contains("absent") => "All five letters were right, only in the wrong order.",
        "unlucky" when row == 5 => "The last guess fitted every clue, and another word was the answer.",
        "unlucky" => "A solid choice with little luck. Over a third of the words were left, and no other word would have done much better.",
        "opener" => "The family's first word of the day. The app picked it, so it gets no rating.",
        "book" => "A strong opening word. It tests common letters in useful places.",
        "inaccuracy" => "A fair guess, but another word would have ruled out more.",
        "mistake" => "This guess left many words, and another word would have ruled out far more.",
        "blunder" => "This guess did not fit the clues. It ruled out almost nothing, or it was the last chance to win.",
        "miss" => "The answer was within reach, and this guess was not it.",
        "dice" => "A few words still fit, differing in one letter. Any of them was a fair pick, so this one was down to luck.",
        "bangi" => "A family word. It always earns the cat.",
        "donut" => "A family word. It always earns the doughnut.",
        "zebra" => "A family word. It always earns the zebra.",
        "ebony" => "A family word. It always earns the piano keys.",
        _ => ""
    };

    public static bool IsRequestError(Exception error) => error is FamilyHubApiException or HttpRequestException
        or OperationCanceledException or JsonException or InvalidOperationException or IOException;

    public static string MarkLabel(IStringLocalizer localizer, string mark) => localizer[mark switch
    {
        "correct" => "right spot", "present" => "different spot", "absent" => "absent", _ => ""
    }].Value;

    public static string KeyLabel(IStringLocalizer localizer, string key, string mark) =>
        mark.Length == 0 ? key : $"{key}, {MarkLabel(localizer, mark)}";

    public static string RowLabel(IStringLocalizer localizer, int row, string letters, Guess? guess) =>
        localizer["Guess {0}: {1}", row + 1, letters.Length == 0 ? localizer["empty"].Value : string.Join(", ",
            letters.Select((letter, column) => KeyLabel(localizer, letter.ToString(), GuessMark(guess, column))))].Value;
}
