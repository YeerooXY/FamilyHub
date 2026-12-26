using FamilyHub.Client.Core;

namespace FamilyHub.App.Components;

// Hint (owner, 25 Dec 2026): a place for the picked piece from which the board can still be filled, or the pieces that have to
// come off first. How many solutions the board has stands beside its level.
public partial class ShapesView
{
    private ShapesHint? hint;
    private HashSet<Square> hintCells = [];
    private bool hinting;
    private string solutionsOf = "";
    private Task<IReadOnlyList<Placement[]>> solutions = Task.FromResult<IReadOnlyList<Placement[]>>([]);

    private string? SolutionCount => solutions is not { IsCompletedSuccessfully: true, Result: { Count: > 0 } known } ? null
        : known.Count >= ShapesHints.Most ? L["More than {0} solutions", ShapesHints.Most.ToString("N0", Language.Culture)].Value
        : known.Count == 1 ? L["1 solution"].Value : L["{0} solutions", known.Count.ToString("N0", Language.Culture)].Value;

    // The colours of the picked piece's landing place and of the hint.
    private string BoardColours => (selected is { } held ? $"--preview:var(--fh-piece-{held % 12});" : "") + (hint?.Piece is { } hinted ? $"--sh-hinted:var(--fh-piece-{hinted % 12})" : "");

    private string? HintNote => hint switch
    {
        { Stays: true } => L["This piece can stay where it is."].Value,
        { Misplaced.Count: 1 } => L["The board can't be filled while the marked piece is there. Take it back."].Value,
        { Misplaced.Count: > 1 } => L["The board can't be filled while the marked pieces are there. Take them back."].Value,
        _ => null
    };

    // Counting takes a moment on a phone, so it runs beside the game and the count appears when it is ready.
    private void FindSolutions()
    {
        ClearHint();
        var puzzle = game.Puzzle;
        if (solutionsOf == puzzle.Seed + puzzle.Level) return;
        solutionsOf = puzzle.Seed + puzzle.Level;
        solutions = Task.Run(() => ShapesHints.Solutions(puzzle));
        _ = ShowCountAsync(solutions);
    }

    private async Task ShowCountAsync(Task counting)
    {
        await counting;
        if (!disposed) await InvokeAsync(StateHasChanged);
    }

    private async Task Hint()
    {
        if (game.Solved || clearing || hinting) return;
        var board = game;
        hinting = true;
        if (!solutions.IsCompleted) StateHasChanged();
        IReadOnlyList<Placement[]> known;
        try { known = await solutions; }
        finally { hinting = false; }
        if (disposed || !ReferenceEquals(game, board) || game.Solved || clearing) return;
        var shown = hint;
        if (ShapesHints.For(game, known, selected) is not { } next) return;
        hint = next;
        hintCells = next.Piece is { } hinted && !next.Stays ? [.. game.CellsOf(hinted, next.At)] : [];
        // Asking again while the same answer is on the board is not another hint.
        if (shown is null || shown.Piece != next.Piece || shown.Stays != next.Stays) game.Hints++;
        if (next.Piece is null) Play("takeoff");
        if (next.Piece is { } piece)
        {
            selected = piece;
            Play("hint");
            if (!next.Stays)
            {
                // The piece turns to the way it goes in, and the keyboard's square on the board moves to its place.
                if (!game[piece].OnBoard && game[piece].Orientation != next.At.Orientation)
                {
                    reoriented = (piece, game[piece].Orientation >= 4 != next.At.Orientation >= 4, reoriented.Count + 1);
                    game.TurnTo(piece, next.At.Orientation, 0);
                }
                var held = game.Puzzle.Pieces[piece].Held(next.At.Orientation);
                cursor = new(next.At.Row + held.Row, next.At.Column + held.Column);
                hover = null;
            }
        }
        announcement = HintNote is { } note ? next.Piece is null ? note + " " + string.Join(", ", next.Misplaced.Select(wrong => L["Piece {0}", wrong + 1].Value)) : note
            : L["Hint: piece {0} goes here. {1}", next.Piece!.Value + 1, string.Join("; ", hintCells.Select(cell => L["Row {0}, column {1}", cell.Row + 1, cell.Column + 1].Value))].Value;
        Save();
    }

    private void ClearHint() => (hint, hintCells) = (null, []);

    // A tap inside the place shown puts the piece exactly there, whichever way it was turned since.
    private Placement? HintedPlace(int piece, Square at) => hint is { Piece: { } hinted, Stays: false } shown && hinted == piece && hintCells.Contains(at) ? shown.At : null;

    // The place shown gets a rim in the colour of its piece.
    private string HintClass(Square at)
    {
        if (!hintCells.Contains(at)) return "";
        bool Rim(int down, int right) => !hintCells.Contains(new(at.Row + down, at.Column + right));
        return "sh-hint" + (Rim(-1, 0) ? " sh-ht" : "") + (Rim(0, 1) ? " sh-hr" : "") + (Rim(1, 0) ? " sh-hb" : "") + (Rim(0, -1) ? " sh-hl" : "")
            + (game.DotOf(hint!.Piece!.Value, hint.At) == at ? " sh-dot" : "");
    }
}
