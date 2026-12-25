using Microsoft.JSInterop;
using FamilyHub.Client.Core;
using static FamilyHub.App.Components.WordleModels;

namespace FamilyHub.App.Components;

// Grades every guess of a finished board on the device, for the daily word and for free play alike (WordleGrades, the server's rules).
public partial class DailyWordle
{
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
    private WordleGrade[] gradeRows = [];

    // The badge whose meaning is open. It belongs to one finished board, so a new word closes it.
    private (string? Key, int Row) openGrade = (null, -1);
    private int OpenGrade => GradesShown && openGrade.Key == gradeKey ? openGrade.Row : -1;
    private void ToggleGrade(int row) => openGrade = OpenGrade == row ? (null, -1) : (gradeKey, row);
    private void GradeKey(Microsoft.AspNetCore.Components.Web.KeyboardEventArgs e)
    {
        if (e.Key == "Escape") openGrade = (null, -1);
    }

    // Escape on the button inside the meaning: the badge that opened it takes the focus.
    private async Task LeaveGrade(Microsoft.AspNetCore.Components.Web.KeyboardEventArgs e, int row)
    {
        if (e.Key != "Escape") return;
        openGrade = (null, -1);
        await JS.InvokeVoidAsync("familyhub.focus", "dw-grade-" + row);
    }

    // A finished board's answer: the server sends it with the result, and the device knows it before that.
    private string? FoundAnswer => puzzle is { Guesses.Length: > 0 } done && Finished ? done.Answer ?? done.LocalSolution : null;

    private WordleGrade[] RowGrades
    {
        get
        {
            if (puzzle is not { Guesses.Length: > 0 } done || !Finished) return [];
            var review = practice ? practiceReview : done.Review;
            // The answer is part of the key: grades made before it arrived (it comes with the server's result) must be made again.
            var key = (practice ? practiceGame : done.Date) + ":" + string.Join(",", done.Guesses.Select(g => g.Word)) + ":" + (done.Answer ?? done.LocalSolution) + (review?.Grades is null ? "" : ":review");
            if (key == gradeKey) return gradeRows;
            gradeKey = key;
            var rows = Grades.Value.Grade([.. done.Guesses.Select(guess => (guess.Word, WordleGrades.Colours(guess.Marks)))],
                done.Answer ?? done.LocalSolution, practice ? null : done.Opener);
            // The list of guesses shows the server's badges, so the board shows the same ones once they are here.
            for (var index = 0; index < rows.Length; index++)
                if (review?.Grades?.ElementAtOrDefault(index) is { } graded && GradeName(graded.Kind) is not null)
                    rows[index] = rows[index] with { Kind = graded.Kind, Better = IsPuzzleWord(graded.Better) ? graded.Better : null };
            return gradeRows = rows;
        }
    }

    internal static readonly Lazy<WordleGrades> Grades = new(() => new(ReadWords("FamilyHub.Wordle.Guesses"), AllowedWords.Value));

    // Win celebration tiers by words left before the winning guess: 6-20, 21-100, 101-200, legendary (more than 200).
    private int WinLuck => puzzle is { Status: "won" } && RowGrades is { Length: > 0 } rows
        ? rows[^1].From switch { <= 5 => 0, <= 20 => 1, <= 100 => 2, <= 200 => 3, _ => 4 } : 0;

    private string GradeLabel(WordleGrade grade) =>
        L["{0}, {1} words left", L[GradeName(grade.Kind) ?? ""].Value, grade.To].Value;
}
