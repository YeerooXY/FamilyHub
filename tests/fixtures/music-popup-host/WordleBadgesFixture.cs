using FamilyHub.App.Components;
using FamilyHub.Client.Core;

/// <summary>A daily word with real marks and badges (tests/wordle_badges.cjs): startup "wordle-badges-abode" plays for ABODE.</summary>
internal static class WordleBadgesFixture
{
    private const string Prefix = "wordle-badges-";
    /// <summary>A poor first word, so the family's word of the day shows its own badge.</summary>
    public const string Opener = "mummy";

    private static string[] Words(string name)
    {
        using var reader = new StreamReader(typeof(DailyWordle).Assembly.GetManifestResourceStream(name)!);
        return reader.ReadToEnd().Split((char[]?)null, StringSplitOptions.RemoveEmptyEntries);
    }

    private static readonly Lazy<WordleGrades> Grades = new(() =>
    {
        var everyday = Words("FamilyHub.Wordle.Guesses").ToHashSet();
        return new(everyday, everyday.Concat(Words("FamilyHub.Wordle.ExtraGuesses")));
    });

    public static string? Answer(string startup) => startup.StartsWith(Prefix) ? startup[Prefix.Length..] : null;

    public static string[] Marks(string guess, string answer)
    {
        var colours = WordleGrades.Colours(guess, answer);
        return [.. new[] { 81, 27, 9, 3, 1 }.Select(place => (colours / place % 3) switch { 2 => "correct", 1 => "present", _ => "absent" })];
    }

    /// <summary>What the server adds to a finished board, with the times of the owner's game of 24 Dec 2026.</summary>
    public static object Review(string[] guesses, string answer)
    {
        var grades = Grades.Value.Grade([.. guesses.Select(guess => (guess, WordleGrades.Colours(guess, answer)))], answer, Opener);
        return new
        {
            remaining = grades.Select(grade => grade.To), hard_rules = true,
            outcome = guesses[^1] == answer ? null : "unlucky", final_options = guesses[^1] == answer ? (int?)null : grades[^1].From,
            grades = grades.Select(grade => new { kind = grade.Kind, better = grade.Better }),
            guess_times_ms = guesses.Select((_, i) => new[] { 400, 14300, 45200, 10100, 754000, 22000 }[i]),
        };
    }
}
