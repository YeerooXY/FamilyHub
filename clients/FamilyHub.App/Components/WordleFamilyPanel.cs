using FamilyHub.Client.Core;
using Microsoft.AspNetCore.Components;
using Microsoft.JSInterop;
using static FamilyHub.App.Components.WordleModels;

namespace FamilyHub.App.Components;

public partial class DailyWordle
{
    private ElementReference familyPanel;

    /// <summary>One person's board of the day as the family sees it: colours for everyone, letters once your own word is done.</summary>
    private sealed record FamilyTry(string Id, string Name, string Label, ListenerProfile Profile, string[][] Rows, string[] Words, int Typed, string? Live, bool Solved)
    {
        public string Tile(int at) => at / 5 < Rows.Length ? Rows[at / 5][at % 5] : at / 5 == Rows.Length && at % 5 < Typed ? "dw-draft" : "";
        public string Letter(int at) => Words.ElementAtOrDefault(at / 5) is { Length: 5 } word && at / 5 < Rows.Length ? word[at % 5].ToString().ToUpperInvariant() : "";
    }

    // The best solution first, then those still playing.
    private IEnumerable<FamilyTry> FamilyTries => familyBoards
        .Select(board => (Board: board, Rows: BoardRows(board)))
        .OrderBy(entry => IsSolved(entry.Rows) ? entry.Rows.Length : 7)
        .ThenBy(entry => IsSolved(entry.Rows) ? BoardTime(entry.Board) ?? long.MaxValue : long.MaxValue)
        .Select(entry =>
        {
            var (board, rows) = entry;
            var own = board.Id == Session.User;
            var name = own ? L["{0} (you)", board.Name].Value : board.Name;
            var live = !own && !board.Finished;
            var guesses = own ? DailyPuzzle?.Guesses ?? board.Guesses : DailyDone ? board.Guesses : null;
            return new FamilyTry(board.Id, name,
                live ? L["{0} is playing, {1} of 6 guesses", name, rows.Length].Value : L["{0}, {1} of 6 guesses", name, rows.Length].Value,
                Session.Profiles.FirstOrDefault(profile => profile.Id == board.Id) ?? new ListenerProfile { Id = board.Id, Name = board.Name },
                rows, guesses?.Select(guess => guess.Word).ToArray() ?? [],
                own && !practice ? draft.Length : board.PlayingNow ? Math.Clamp(board.DraftCount, 0, 5) : 0,
                live ? board.PlayingNow ? "now" : "away" : null, IsSolved(rows));
        });

    private async Task OpenFamilyPanel()
    {
        if (module is null) earlyTap = OpenFamilyPanel;
        else await module.InvokeVoidAsync("open", familyPanel, "dw-family-open");
    }
}
