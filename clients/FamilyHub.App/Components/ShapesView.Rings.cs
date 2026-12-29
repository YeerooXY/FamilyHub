using System.Globalization;
using FamilyHub.Client.Core;

namespace FamilyHub.App.Components;

// The rings of hard boards (owner, 24 Dec 2026: an extra block that comes up where two ends meet) and the look and name of every
// board square. The dots of two pieces next to a ring make a block grow in it, and the board is solved once every ring is filled.
public partial class ShapesView
{
    // What rings are for is said above the board until this person has filled one; the line stays until the next board, so nothing moves.
    private bool ringNote;
    private string RingsKnownKey => $"shapes-{Session.User}-rings-known";

    private string RingWaits => L["Every piece is down, but a ring is still empty. Each ring needs two dots next to it."].Value;
    private int FilledRings => game.Puzzle.Rings.Count(ring => game.Dots(ring).Count > 1);

    // The dots next to each ring, for a board after that many steps.
    internal static Dictionary<Square, IReadOnlyList<(int Piece, Square At)>> Rings(ShapesGame shown, int steps) =>
        shown.Puzzle.Rings.ToDictionary(ring => ring, ring => shown.Dots(ring, steps));

    private static bool Beside(Square? dot, Square ring) => dot is { } at && Math.Abs(at.Row - ring.Row) + Math.Abs(at.Column - ring.Column) == 1;

    internal static string RingClass(IReadOnlyList<(int Piece, Square At)>? dots) => dots switch { null => "", { Count: 0 } => "sh-ring", { Count: 1 } => "sh-ring sh-lit", _ => "sh-ring sh-grown" };

    // The block goes from the first piece's colour into the second's, in the direction from one dot to the other.
    internal static string RingColours(IReadOnlyList<(int Piece, Square At)> dots)
    {
        if (dots.Count == 0) return "";
        var one = $"--sh-one:var(--fh-piece-{dots[0].Piece % 12})";
        if (dots.Count == 1) return one;
        var way = Math.Atan2(dots[1].At.Column - dots[0].At.Column, dots[0].At.Row - dots[1].At.Row) * 180 / Math.PI;
        return $"{one};--sh-two:var(--fh-piece-{dots[1].Piece % 12});--sh-way:{way.ToString("0", CultureInfo.InvariantCulture)}deg";
    }

    // Grooves and rounded corners where a placed piece meets the edge or another piece. A block in a ring joins the two dots it grew from.
    internal static string Edges(int[,] owners, Dictionary<Square, IReadOnlyList<(int Piece, Square At)>> rings, Square at)
    {
        bool Joins(Square ring, Square dot) => rings.GetValueOrDefault(ring) is { Count: > 1 } dots && dots.Any(end => end.At == dot);
        var owner = owners[at.Row, at.Column];
        if (owner < 0 && rings.GetValueOrDefault(at) is not { Count: > 1 }) return "";
        bool Other(int down, int right)
        {
            var next = new Square(at.Row + down, at.Column + right);
            return !Joins(next, at) && !Joins(at, next) && (next.Row < 0 || next.Column < 0 || next.Row >= owners.GetLength(0) || next.Column >= owners.GetLength(1)
                || owner < 0 || owners[next.Row, next.Column] != owner);
        }
        return (Other(-1, 0) ? "sh-et " : "") + (Other(0, 1) ? "sh-er " : "") + (Other(1, 0) ? "sh-eb " : "") + (Other(0, -1) ? "sh-el" : "");
    }

    private string CellLabel(int[,] owners, Square at, int owner, bool wall, IReadOnlyList<(int Piece, Square At)>? ring)
    {
        var place = L["Row {0}, column {1}", at.Row + 1, at.Column + 1].Value;
        if (wall) return WallLabel(L, game.Puzzle, owners, at, place);
        if (ring is not null) return L[ring.Count switch { 0 => "{0}: ring", 1 => "{0}: ring, one dot next to it", _ => "{0}: ring, filled" }, place].Value;
        if (hintCells.Contains(at)) return L["{0}: hint", place].Value;
        if (owner < 0) return L["{0}: empty", place].Value;
        return L[Shown.DotOf(owner, Shown[owner]) == at ? "{0}: piece {1}, dot" : "{0}: piece {1}", place, owner + 1].Value;
    }

    private string PieceLabel(int piece, IReadOnlyList<Square> cells, Square? dot)
    {
        var (wide, tall) = (cells.Max(cell => cell.Column) + 1, cells.Max(cell => cell.Row) + 1);
        return dot is { } at ? L["Piece {0}: {1} squares, {2} wide and {3} tall, a dot in row {4}, column {5}", piece + 1, cells.Count, wide, tall, at.Row + 1, at.Column + 1].Value
            : L["Piece {0}: {1} squares, {2} wide and {3} tall", piece + 1, cells.Count, wide, tall].Value;
    }
}
