using System.Globalization;

namespace FamilyHub.App.Components;

// The Games tile of Topple: a small floor seen from a corner, with the block standing next to the hole. Drawn as plain polygons,
// far tiles first; topple.css colours each side.
public static class ToppleArt
{
    private static readonly string[] Floor = ["####.", "#####", ".#X##", ".####"];

    public static readonly IReadOnlyList<(string Points, string Class)> Sides = [.. Draw()];

    private static IEnumerable<(string, string)> Draw()
    {
        for (var row = 0; row < Floor.Length; row++)
            for (var column = 0; column < Floor[row].Length; column++)
            {
                if (Floor[row][column] == '.') continue;
                var odd = (row + column) % 2 == 1 ? " odd" : "";
                foreach (var side in Box(column + .03, row + .03, .94, -.3, 0)) yield return (side.Points, side.Side + odd);
                if (Floor[row][column] == 'X') yield return (Shape((column + .12, row + .12, 0), (column + .88, row + .12, 0), (column + .88, row + .88, 0), (column + .12, row + .88, 0)), "top hole");
                if ((row, column) == (1, 1))
                    foreach (var side in Box(column + .07, row + .07, .86, 0, 1.86)) yield return (side.Points, side.Side + " block");
            }
    }

    private static IEnumerable<(string Points, string Side)> Box(double x, double y, double size, double low, double high)
    {
        var (right, near) = (x + size, y + size);
        yield return (Shape((x, near, low), (right, near, low), (right, near, high), (x, near, high)), "left");
        yield return (Shape((right, near, low), (right, y, low), (right, y, high), (right, near, high)), "right");
        yield return (Shape((x, y, high), (right, y, high), (right, near, high), (x, near, high)), "top");
    }

    private static string Shape(params (double X, double Y, double Z)[] corners) => string.Join(' ', corners.Select(corner =>
        string.Create(CultureInfo.InvariantCulture, $"{(corner.X - corner.Y) * .87:0.###},{(corner.X + corner.Y) * .5 - corner.Z:0.###}")));
}
