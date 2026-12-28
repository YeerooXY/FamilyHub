namespace FamilyHub.Client.Core;

public enum PuzzleFinishKind { First, Best, Tied, Slower }

/// <summary>How a solved Sudoku or Shapes board stands against the player's own times at its level (28 Dec 2026). Times count in whole seconds, as the screen
/// shows them, so a new best is always at least a second faster.</summary>
public sealed record PuzzleFinish(PuzzleFinishKind Kind, long? AgainstMs, long DifferenceMs)
{
    /// <param name="ms">This puzzle's time.</param>
    /// <param name="before">The best time when it was solved, without this puzzle.</param>
    /// <param name="now">The best time today, which a later puzzle may have improved.</param>
    public static PuzzleFinish Of(long ms, long? before, long? now)
    {
        var mine = ms / 1000;
        if (now / 1000 < mine) return new(PuzzleFinishKind.Slower, now, (mine - now!.Value / 1000) * 1000);
        if (before is not { } earlier) return new(PuzzleFinishKind.First, null, 0);
        if (earlier / 1000 < mine) return new(PuzzleFinishKind.Slower, earlier, (mine - earlier / 1000) * 1000);
        return earlier / 1000 == mine ? new(PuzzleFinishKind.Tied, earlier, 0) : new(PuzzleFinishKind.Best, earlier, (earlier / 1000 - mine) * 1000);
    }
}
