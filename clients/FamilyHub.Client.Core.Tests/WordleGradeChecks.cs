using System.Diagnostics;
using System.Text.Json;
using FamilyHub.Client.Core;

/// <summary>Holds the app's Wordle badges to the server's: both read tests/fixtures/wordle-grades.json.</summary>
internal static class WordleGradeChecks
{
    private sealed record Game(string Answer, string? Opener, string[] Guesses, int[] Left, string?[][] Badges);

    public static int Run()
    {
        var checks = 0;
        void Check(bool value, string message) { if (!value) throw new Exception(message); checks++; }

        var root = new DirectoryInfo(AppContext.BaseDirectory);
        while (root is not null && !Directory.Exists(Path.Combine(root.FullName, "music_web", "wordle_data"))) root = root.Parent;
        string Read(params string[] parts) => File.ReadAllText(Path.Combine([root!.FullName, .. parts]));
        string[] Words(string name) => Read("music_web", "wordle_data", name).Split((char[]?)null, StringSplitOptions.RemoveEmptyEntries);
        var everyday = Words("guesses.txt").ToHashSet();
        var grades = new WordleGrades(everyday, everyday.Concat(Words("extra_guesses.txt")));

        Check(WordleGrades.Colours("adobe", "abode") == 2 * 81 + 1 * 27 + 2 * 9 + 1 * 3 + 2, "Swapped letters are yellow");
        Check(WordleGrades.Colours("eerie", "steer") == 1 * 81 + 1 * 27 + 1 * 9, "A letter is marked as often as the answer has it");
        Check(WordleGrades.Colours(["correct", "present", "absent", "absent", "correct"]) == 2 * 81 + 27 + 2, "Marks give the same number as the words");

        var games = JsonSerializer.Deserialize<Game[]>(Read("tests", "fixtures", "wordle-grades.json"), new JsonSerializerOptions(JsonSerializerDefaults.Web))!;
        Check(games.Length > 50 && games.SelectMany(game => game.Badges).Select(badge => badge[0]).Distinct().Count() > 14, "The shared games cover the badges");
        var clock = Stopwatch.StartNew();
        foreach (var game in games)
        {
            var graded = grades.Grade([.. game.Guesses.Select(word => (word, WordleGrades.Colours(word, game.Answer)))], game.Answer, game.Opener);
            for (var row = 0; row < graded.Length; row++)
                Check((graded[row].Kind, graded[row].To, graded[row].Better) == (game.Badges[row][0], game.Left[row], game.Badges[row][1]),
                    $"{game.Guesses[row]} for {game.Answer}: the server says {game.Badges[row][0]} {game.Badges[row][1]} {game.Left[row]}, the app {graded[row]}");
        }
        Console.WriteLine($"Wordle badges: {games.Length} games in {clock.ElapsedMilliseconds} ms");

        // The owner's game of 24 Dec 2026: ADOBE had every letter of ABODE, so it was bad luck and not merely excellent.
        var swapped = grades.Grade([.. "patch slare adobe abode".Split(' ').Select(word => (word, WordleGrades.Colours(word, "abode")))], "abode");
        Check(string.Join(" ", swapped.Select(grade => grade.Kind)) == "good excellent unlucky best", "Swapped letters are unlucky: " + string.Join(" ", swapped.Select(grade => grade.Kind)));
        return checks;
    }
}
