using static FamilyHub.App.Components.WordleModels;

namespace FamilyHub.App.Components;

// Grades every guess of a finished board on the device, for the daily word and for free play alike.
// A win is graded by the odds it beat, any other guess by how many words it left (same rules as the server).
public partial class DailyWordle
{
    private sealed record RowGrade(string Kind, int From, int To, string? Better = null);

    private string? gradeKey, gradesTimerKey, gradesShownKey;
    private bool GradesShown => RowGrades.Length == 0 || gradesShownKey == gradeKey;

    // The badges pop in one after another; the free-play button and the meaning wait for the last count to settle.
    private async Task ShowGradesAfterAnimation()
    {
        var rows = RowGrades;
        if (rows.Length == 0 || gradesTimerKey == gradeKey) return;
        var key = gradesTimerKey = gradeKey;
        var wait = (revealRow >= 0 ? RevealMilliseconds + 1100 : 300) + (rows.Length - 1) * 520 + 1800 + 150;
        try { await Task.Delay(wait, lifetime.Token); }
        catch (OperationCanceledException) { return; }
        await InvokeAsync(() =>
        {
            if (disposed || key != gradeKey) return;
            gradesShownKey = key;
            StateHasChanged();
        });
    }
    private RowGrade[] gradeRows = [];

    // The badge whose meaning is open. It belongs to one finished board, so a new word closes it.
    private (string? Key, int Row) openGrade = (null, -1);
    private int OpenGrade => GradesShown && openGrade.Key == gradeKey ? openGrade.Row : -1;
    private void ToggleGrade(int row) => openGrade = OpenGrade == row ? (null, -1) : (gradeKey, row);
    private void GradeKey(Microsoft.AspNetCore.Components.Web.KeyboardEventArgs e)
    {
        if (e.Key == "Escape") openGrade = (null, -1);
    }

    private RowGrade[] RowGrades
    {
        get
        {
            if (puzzle is not { Guesses.Length: > 0 } done || !Finished) return [];
            var review = practice ? practiceReview : done.Review;
            // The answer is part of the key: grades made before it arrived (it comes with the server's result) must be made again.
            var key = done.Date + ":" + string.Join(",", done.Guesses.Select(g => g.Word)) + ":" + (done.Answer ?? done.LocalSolution) + (review?.Grades is null ? "" : ":review");
            if (key == gradeKey) return gradeRows;
            gradeKey = key;
            var pool = AllowedWords.Value.ToList();
            if ((done.Answer ?? done.LocalSolution) is { } answer && !AllowedWords.Value.Contains(answer)) pool.Add(answer);
            var rows = new List<RowGrade>();
            for (var index = 0; index < done.Guesses.Length; index++)
            {
                var guess = done.Guesses[index];
                var won = guess.Marks.All(mark => mark == "correct");
                var before = pool.Count;
                var possible = pool.Contains(guess.Word);
                var coinFlip = possible && CoinFlip(pool);
                pool = pool.Where(word => MarksFor(guess.Word, word).SequenceEqual(guess.Marks)).ToList();
                var after = won ? 0 : pool.Count;
                var kind = EasterEggs.TryGetValue(guess.Word, out var egg) && !won ? egg
                    : coinFlip && !won && before > 1 ? "dice"
                    : GradeKind(before, after, won, possible, index == 0 && BookOpeners.Contains(guess.Word), 6 - index);
                // The suggested word comes from the server's review, which uses the same grades.
                var better = review?.Grades?.ElementAtOrDefault(index) is { } graded && graded.Kind == kind && IsPuzzleWord(graded.Better) ? graded.Better : null;
                rows.Add(new(kind, before, after, better));
            }
            return gradeRows = rows.ToArray();
        }
    }

    private static readonly HashSet<string> BookOpeners = ["adieu", "arise", "crate", "raise", "slate", "stare", "trace"];
    // Family words with their own badge whenever they are guessed (owner, 13 Dec 2026). Same list as the server.
    private static readonly Dictionary<string, string> EasterEggs = new() { ["bangi"] = "bangi", ["donut"] = "donut", ["zebra"] = "zebra", ["ebony"] = "ebony" };

    // The words still possible differ in one place only (DIVER, RIVER, LIVER): picking any of them is a roll of the dice,
    // not a blunder (owner, 13 Dec 2026). Same rule as the server.
    private static bool CoinFlip(List<string> words) =>
        words.Count is >= 2 and <= 26 && Enumerable.Range(0, 5).Count(i => words.All(word => word[i] == words[0][i])) >= 4;

    private static string GradeKind(int count, int after, bool won, bool possible, bool bookOpener, int turns)
    {
        // Most solves come from 5-20 words left; more than 20 is a lucky hit and more than 200 legendary. Same as the server.
        if (won) return count > 200 ? "legendary" : count > 20 ? "brilliant" : count > 5 ? "great" : "best";
        if (count == 1) return turns > 1 ? "miss" : "blunder";
        if (turns == 1) return possible ? "miss" : "blunder";
        var share = after / (double)count;
        if (count >= 1000 && (after < 10 || share <= 0.015)) return "brilliant";
        if (bookOpener && share > 0.06) return "book";
        return share switch { <= 0.06 => "excellent", <= 0.15 => "good", <= 0.35 => "inaccuracy", <= 0.6 => "mistake", _ => "blunder" };
    }

    // Win celebration tiers by words left before the winning guess: 6-20, 21-100, 101-200, legendary (more than 200).
    private int WinLuck => puzzle is { Status: "won" } && RowGrades is { Length: > 0 } rows
        ? rows[^1].From switch { <= 5 => 0, <= 20 => 1, <= 100 => 2, <= 200 => 3, _ => 4 } : 0;

    private string GradeLabel(RowGrade grade) =>
        L["{0}, {1} words left", L[GradeName(grade.Kind) ?? ""].Value, grade.To].Value;

    private static string[] MarksFor(string guess, string answer)
    {
        var marks = new string[5];
        var rest = answer.ToCharArray();
        for (var i = 0; i < 5; i++)
        {
            if (guess[i] == rest[i]) { marks[i] = "correct"; rest[i] = '\0'; }
            else marks[i] = "absent";
        }
        for (var i = 0; i < 5; i++)
        {
            if (marks[i] != "absent") continue;
            var at = Array.IndexOf(rest, guess[i]);
            if (at < 0) continue;
            marks[i] = "present"; rest[at] = '\0';
        }
        return marks;
    }
}
