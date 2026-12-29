using FamilyHub.Client.Core;

namespace FamilyHub.App.Components;

// Checkpoints (owner, 24 Dec 2026): a position the player is sure of, kept with the saved game. When a guess fails, Go back
// returns to it in one step, to the cell the guess began in. Checkpoints can follow one another, for a guess inside a guess;
// pressed at a checkpoint, Go back takes that one away and returns to the one before it.
public partial class SudokuView
{
    /// <summary>The board at a checkpoint, and the first cell written after it.</summary>
    private sealed record Checkpoint(string Values, int[] Notes, int Guess = -1);

    private const int CheckpointsKept = 10;
    private List<Checkpoint> checkpoints = [];

    private Checkpoint? Latest => checkpoints.Count > 0 ? checkpoints[^1] : null;
    private bool AtCheckpoint => together is not null ? together.AtCheckpoint : Latest is { } latest && values.AsSpan().SequenceEqual(latest.Values) && notes.AsSpan().SequenceEqual(latest.Notes);
    private bool HasCheckpoint => !solved && (together?.HasCheckpoint ?? checkpoints.Count > 0);
    private bool CanGoBack => HasCheckpoint && (!AtCheckpoint || together is null && checkpoints.Count > 1);
    private bool SinceCheckpoint(int cell) => Latest is { } latest && !solved && values[cell] != latest.Values[cell];

    // Sets a checkpoint, or takes it away again while nothing was written after it.
    private void ToggleCheckpoint()
    {
        if (solved) return;
        Sound("flag");
        if (together is { } board)
        {
            board.ToggleCheckpoint();
            announcement = L[board.HasCheckpoint ? "Checkpoint set. Go back takes away what you write from here on." : "Checkpoint removed"].Value;
            return;
        }
        if (AtCheckpoint)
        {
            checkpoints.RemoveAt(checkpoints.Count - 1);
            announcement = L["Checkpoint removed"].Value;
        }
        else
        {
            checkpoints.Add(new(new(values), [.. notes]));
            if (checkpoints.Count > CheckpointsKept) checkpoints.RemoveAt(0);
            announcement = L["Checkpoint set. Go back returns to this position."].Value;
        }
        Save();
    }

    private void LeaveCheckpoint(int cell) { if (together is null && AtCheckpoint) checkpoints[^1] = checkpoints[^1] with { Guess = cell }; }

    private void GoBack()
    {
        if (!CanGoBack) return;
        Sound("goback");
        if (together is { } board)
        {
            if (board.GoBack() is { } first) selected = first;
            SentTogether();
            announcement = L["Back at the checkpoint"].Value;
            Changed();
            return;
        }
        if (AtCheckpoint) checkpoints.RemoveAt(checkpoints.Count - 1);
        var latest = checkpoints[^1];
        Write([.. Enumerable.Range(0, Sudoku.Cells).Where(cell => values[cell] != latest.Values[cell] || notes[cell] != latest.Notes[cell])
            .OrderBy(cell => cell != latest.Guess).Select(cell => new Move(cell, latest.Values[cell], latest.Notes[cell]))]);
        if (latest.Guess >= 0) selected = latest.Guess;
        announcement = L["Back at the checkpoint"].Value;
        Changed();
    }

    // Nobody empties a shared board, so there the place only goes back.
    private void BackOrClear() { if (HasCheckpoint) GoBack(); else if (together is null) ClearBoard(); }

    // Checkpoints of a saved game, without any that does not belong to this puzzle.
    private List<Checkpoint> Kept(List<Checkpoint>? saved) => solved || saved is null ? []
        : [.. saved.Where(point => point is { Values.Length: Sudoku.Cells, Notes.Length: Sudoku.Cells, Guess: >= -1 and < Sudoku.Cells }
            && Enumerable.Range(0, Sudoku.Cells).All(cell => puzzle.Givens[cell] == '0' || puzzle.Givens[cell] == point.Values[cell])).TakeLast(CheckpointsKept)];
}
