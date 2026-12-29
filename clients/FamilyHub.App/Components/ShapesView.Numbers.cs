using FamilyHub.Client.Core;
using Microsoft.Extensions.Localization;

namespace FamilyHub.App.Components;

// Barriers with a number (owner, 29 Dec 2026): so many different pieces have to touch the barrier's sides.
public partial class ShapesView
{
    // Said above the board until this person has solved a board with numbers, after what rings are for is known.
    private bool numberNote;
    private string NumbersKnownKey => $"shapes-{Session.User}-numbers-known";

    // Every piece is down and the board is not solved.
    private string Missing => FilledRings < game.Puzzle.Rings.Count ? RingWaits : NumberWaits(L);
    internal static string NumberWaits(IStringLocalizer text) => text["Every piece is down, but a number is wrong. It says how many different pieces have to touch it."].Value;

    // Green once everything around the barrier is covered and the number is right, red when it cannot get right any more without a piece moving.
    internal static string NumberClass(ShapesPuzzle puzzle, int[,] owners, Square at)
    {
        if (!puzzle.Numbers.TryGetValue(at, out var number)) return "";
        var touching = ShapesGame.Touching(owners, at);
        var closed = Shapes.Neighbours(at, puzzle.Rows, puzzle.Columns).All(next => owners[next.Row, next.Column] >= 0 || puzzle.Blocked.Contains(next) || puzzle.Rings.Contains(next));
        return touching > number || closed && touching < number ? "sh-number sh-number-wrong" : closed ? "sh-number sh-number-right" : "sh-number";
    }

    internal static string WallLabel(IStringLocalizer text, ShapesPuzzle puzzle, int[,] owners, Square at, string place) => puzzle.Numbers.TryGetValue(at, out var number)
        ? text["{0}: barrier with the number {1}, touched by {2}", place, number, ShapesGame.Touching(owners, at)].Value : text["{0}: barrier", place].Value;
}
