using FamilyHub.Client.Core;

// How a solved Sudoku or Shapes board stands against the player's best time.
internal static class PuzzleFinishChecks
{
    public static int Run()
    {
        (string Name, long Ms, long? Before, long? Now, PuzzleFinish Stands)[] cases =
        [
            ("faster", 272_000, 344_000, 272_000, new(PuzzleFinishKind.Best, 344_000, 72_000)),
            ("slower", 370_000, 272_000, 272_000, new(PuzzleFinishKind.Slower, 272_000, 98_000)),
            ("the same second", 272_100, 272_900, 272_100, new(PuzzleFinishKind.Tied, 272_900, 0)),
            ("first at the level", 272_000, null, 272_000, new(PuzzleFinishKind.First, null, 0)),
            ("beaten since", 272_000, 344_000, 200_000, new(PuzzleFinishKind.Slower, 200_000, 72_000)),
            ("nothing known", 272_000, null, null, new(PuzzleFinishKind.First, null, 0)),
        ];
        foreach (var (name, ms, before, now, stands) in cases)
            if (PuzzleFinish.Of(ms, before, now) is var found && found != stands) throw new Exception($"A solved puzzle, {name}: {found}");
        return cases.Length;
    }
}
