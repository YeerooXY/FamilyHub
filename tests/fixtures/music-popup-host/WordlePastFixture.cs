using Microsoft.AspNetCore.WebUtilities;

// Past words (11 Dec 2026): the day list and one finished day's boards, for tests/wordle_past.cjs.
internal static class WordlePastFixture
{
    private static readonly (string Date, string Word)[] Days = [("2026-11-20", "GRAPE"), ("2026-11-19", "BRAVE"), ("2026-11-18", "SLATE")];

    private static string[] Marks(string guess, string answer)
    {
        var marks = new string[5];
        var left = answer.ToList();
        for (var i = 0; i < 5; i++) if (guess[i] == answer[i]) { marks[i] = "correct"; left.Remove(guess[i]); }
        for (var i = 0; i < 5; i++)
        {
            if (marks[i] is not null) continue;
            marks[i] = left.Remove(guess[i]) ? "present" : "absent";
        }
        return marks;
    }

    private static object Board(string id, string name, string answer, long active, params string[] words)
    {
        var rows = words.Select(word => Marks(word, answer)).ToArray();
        return new { id, name, rows, finished = true, active_ms = active,
            guesses = words.Select((word, index) => new { word, marks = rows[index] }).ToArray(), review = WordleBadgesFixture.Review(words, answer) };
    }

    public static object? Reply(string path, Uri uri, string today)
    {
        // Your words (17 Dec 2026), oldest first, for tests/wordle_words.cjs.
        if (path == "/api/wordle/collection")
            return new { words = new[] { "slate", "brave", "grape", "adieu", "crane", "about", "sassy", "zebra", "abbey", "angle" },
                count = 10, family = 41, total = 16081 };
        if (path == "/api/wordle/history")
            return new
            {
                more = false,
                days = Days.Select(day => new
                {
                    date = day.Date, word = day.Word,
                    you = new { id = "fixture", name = "Alex", status = "won", guesses = 3 },
                    family = Array.Empty<object>()
                })
            };
        var date = QueryHelpers.ParseQuery(uri.Query).TryGetValue("date", out var value) ? value.ToString() : "";
        if (path != "/api/wordle/family" || date.Length == 0 || date == today) return null;
        var answer = (Days.FirstOrDefault(day => day.Date == date).Word ?? "GRAPE").ToLowerInvariant();
        return new
        {
            date, word = answer.ToUpperInvariant(), family_revealed = true,
            family = new[]
            {
                Board("fixture", "Alex", answer, 23000, "slate", "crane", answer),
                Board("june", "June", answer, 11000, "brave", answer),
                Board("zaza", "Zaza", answer, 142000, "audio", "whisk", "frost", "plumb", "dandy", "chunk"),
            }
        };
    }
}
