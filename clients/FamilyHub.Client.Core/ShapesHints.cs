namespace FamilyHub.Client.Core;

/// <summary>
/// The answer to Hint. Piece goes At a place from which the board can still be filled, and Stays means it lies there already.
/// With no Piece, the board cannot be filled as it is: the Misplaced pieces have to come off first.
/// </summary>
public sealed record ShapesHint(int? Piece, Placement At, bool Stays, IReadOnlyList<int> Misplaced);

public static class ShapesHints
{
    /// <summary>Counting ends here. Easy and medium boards stay below it; only hard boards from before the rings go over.</summary>
    public const int Most = 10_000;

    public static IReadOnlyList<Placement[]> Solutions(ShapesPuzzle puzzle) => ShapesSolver.Solutions(puzzle, Most);

    /// <summary>
    /// A place for the picked piece, or for a piece from the tray when none is picked. It goes with every piece already down, and
    /// of all such places it is the one that leaves the most ways to finish.
    /// </summary>
    public static ShapesHint? For(ShapesGame game, IReadOnlyList<Placement[]> solutions, int? picked)
    {
        // The squares under a piece and the one under its dot: two turns of a symmetric piece can cover the same squares.
        var known = new Dictionary<(int, Placement), string>();
        string Covers(int piece, Placement at) => known.TryGetValue((piece, at), out var squares) ? squares
            : known[(piece, at)] = string.Join(' ', game.CellsOf(piece, at).Select(cell => cell.Row * 16 + cell.Column).Order()) + "|" + game.DotOf(piece, at);
        bool Same(int piece, Placement at) => Covers(piece, at) == Covers(piece, game[piece]);

        var pieces = game.Puzzle.Pieces.Select(piece => piece.Id).ToList();
        var down = pieces.Where(piece => game[piece].OnBoard).ToList();
        var others = down.Where(piece => piece != picked).ToList();
        var open = solutions.Where(way => others.All(piece => Same(piece, way[piece]))).ToList();
        if (open.Count == 0 && solutions.Count >= Most)
            open = [.. ShapesSolver.Solutions(game.Puzzle, 200, others.ToDictionary(piece => piece, piece => game[piece]))];
        if (open.Count > 0)
        {
            if (picked is { } placed && game[placed].OnBoard && open.Any(way => Same(placed, way[placed]))) return new(placed, game[placed], true, []);
            var free = picked is { } one ? [one] : pieces.Where(piece => !game[piece].OnBoard).ToList();
            return free.SelectMany(piece => open.GroupBy(way => Covers(piece, way[piece])).Select(place => (Piece: piece, place.First()[piece], Ways: place.Count())))
                .OrderByDescending(place => place.Ways).ThenBy(place => place.Piece).Select(place => new ShapesHint(place.Piece, place.Item2, false, [])).FirstOrDefault();
        }
        // No solution has all these pieces where they are. The one that keeps the most of them tells which have to move.
        var nearest = solutions.MaxBy(way => down.Count(piece => Same(piece, way[piece])));
        return nearest is null ? null : new(null, default, false, [.. down.Where(piece => !Same(piece, nearest[piece]))]);
    }
}
