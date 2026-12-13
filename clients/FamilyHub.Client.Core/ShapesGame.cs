using System.Security.Cryptography;
using System.Text;
using System.Text.Json;

namespace FamilyHub.Client.Core;

/// <summary>Where a piece sits: its orientation, and the board cell under the top-left of its bounding box (row -1 is the tray).</summary>
public readonly record struct Placement(int Orientation, int Row, int Column)
{
    public bool OnBoard => Row >= 0;
}

/// <summary>A game as saved on the device.</summary>
public sealed record ShapesSave(string Seed, string Level, bool Daily, Placement[] Pieces, long ActiveMs, int Moves, int Turns);

// One game of Shapes: every piece starts in the tray and is placed, turned, flipped or taken back until the board is full.
public sealed class ShapesGame
{
    private readonly Placement[] pieces;

    public ShapesGame(ShapesPuzzle puzzle, bool daily)
    {
        Puzzle = puzzle;
        Daily = daily;
        pieces = puzzle.Pieces.Select(_ => new Placement(0, -1, -1)).ToArray();
    }

    public ShapesPuzzle Puzzle { get; }
    public bool Daily { get; }
    public long ActiveMs { get; set; }
    public int Moves { get; private set; }
    public int Turns { get; private set; }
    public Placement this[int piece] => pieces[piece];
    public bool Solved => pieces.All(piece => piece.OnBoard);
    public int PlacedCount => pieces.Count(piece => piece.OnBoard);

    public IEnumerable<Square> CellsOf(int piece, Placement at) =>
        Puzzle.Pieces[piece].Oriented(at.Orientation).Select(cell => new Square(cell.Row + at.Row, cell.Column + at.Column));

    /// <summary>The piece covering each board cell, or -1.</summary>
    public int[,] Owners()
    {
        var owners = new int[Puzzle.Rows, Puzzle.Columns];
        for (var r = 0; r < Puzzle.Rows; r++) for (var c = 0; c < Puzzle.Columns; c++) owners[r, c] = -1;
        for (var piece = 0; piece < pieces.Length; piece++)
            if (pieces[piece].OnBoard)
                foreach (var cell in CellsOf(piece, pieces[piece])) owners[cell.Row, cell.Column] = piece;
        return owners;
    }

    /// <summary>True when the piece fits there: inside the board and over no other piece.</summary>
    public bool Fits(int piece, Placement at)
    {
        if (!at.OnBoard) return true;
        var owners = Owners();
        return CellsOf(piece, at).All(cell => cell.Row >= 0 && cell.Column >= 0 && cell.Row < Puzzle.Rows && cell.Column < Puzzle.Columns
            && owners[cell.Row, cell.Column] is var owner && (owner < 0 || owner == piece));
    }

    public bool Place(int piece, int row, int column)
    {
        var at = pieces[piece] with { Row = row, Column = column };
        if (!at.OnBoard || !Fits(piece, at)) return false;
        pieces[piece] = at;
        Moves++;
        return true;
    }

    public void Remove(int piece)
    {
        if (!pieces[piece].OnBoard) return;
        pieces[piece] = pieces[piece] with { Row = -1, Column = -1 };
        Moves++;
    }

    /// <summary>Turns or flips a piece. On the board it stays where it is if it still fits, otherwise it goes back to the tray.</summary>
    public bool Reorient(int piece, bool flip)
    {
        var current = pieces[piece];
        var next = current with { Orientation = flip ? Shapes.Flipped(current.Orientation) : Shapes.Turned(current.Orientation) };
        Turns++;
        if (next.OnBoard && !Fits(piece, next)) { pieces[piece] = next with { Row = -1, Column = -1 }; return false; }
        pieces[piece] = next;
        return true;
    }

    public ShapesSave Save() => new(Puzzle.Seed, Puzzle.Level.ToString(), Daily, [.. pieces], ActiveMs, Moves, Turns);

    public static ShapesGame? Restore(ShapesSave save)
    {
        if (!Enum.TryParse<ShapesLevel>(save.Level, out var level)) return null;
        try
        {
            var puzzle = Shapes.TryParseDaily(save.Seed, out var day) ? Shapes.Daily(day) : Shapes.Generate(save.Seed, level);
            if (save.Pieces.Length != puzzle.Pieces.Count) return null;
            var game = new ShapesGame(puzzle, save.Daily) { ActiveMs = Math.Max(0, save.ActiveMs), Moves = save.Moves, Turns = save.Turns };
            for (var piece = 0; piece < save.Pieces.Length; piece++)
            {
                var at = save.Pieces[piece] with { Orientation = Math.Clamp(save.Pieces[piece].Orientation, 0, 7) };
                game.pieces[piece] = at with { Row = -1, Column = -1 };
                // A saved place that no longer fits (an edited save) goes back to the tray.
                if (at.OnBoard && game.Fits(piece, at)) game.pieces[piece] = at;
            }
            return game;
        }
        catch (InvalidOperationException) { return null; }
    }

    /// <summary>The solved board for the server, in the same store the Fitness and Sudoku results use.</summary>
    public PendingFitness Result(DateTimeOffset when)
    {
        var data = new Dictionary<string, object>
        {
            ["seed"] = Puzzle.Seed, ["level"] = Puzzle.Level.ToString(), ["daily"] = Daily, ["active_ms"] = Math.Max(1, ActiveMs),
            ["moves"] = Math.Min(Moves, 5000), ["turns"] = Math.Min(Turns, 5000)
        };
        var id = Convert.ToHexString(SHA256.HashData(Encoding.UTF8.GetBytes("shapes|" + Puzzle.Seed))).ToLowerInvariant()[..32];
        return new PendingFitness(id, "shapes", when.ToUnixTimeSeconds(), JsonSerializer.Serialize(data));
    }
}
