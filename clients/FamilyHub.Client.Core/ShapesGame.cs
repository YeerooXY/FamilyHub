using System.Security.Cryptography;
using System.Text;
using System.Text.Json;

namespace FamilyHub.Client.Core;

/// <summary>Where a piece sits: its orientation, and the board cell under the top-left of its bounding box (row -1 is the tray).</summary>
public readonly record struct Placement(int Orientation, int Row, int Column)
{
    public bool OnBoard => Row >= 0;
}

/// <summary>One piece in the order the board was filled, with the play time when it went down.</summary>
public sealed record ShapesStep(int Piece, Placement At, long Ms);

/// <summary>A game as saved on the device. Version is the board generator's; saves from before it was written count as 1.</summary>
public sealed record ShapesSave(string Seed, string Level, bool Daily, Placement[] Pieces, long ActiveMs, int Moves, int Turns, int Version = 1, ShapesStep[]? Steps = null, int Hints = 0);

// One game of Shapes: every piece starts in the tray and is placed, turned, flipped or taken back until the board is full.
public sealed class ShapesGame
{
    private readonly Placement[] pieces;
    // The pieces on the board in the order they were placed. A piece that was moved counts from its last move.
    private readonly List<(int Piece, long Ms)> order = [];
    // The board square a turned piece is held by, so turning it on and on never walks it across the board.
    private readonly Dictionary<int, Square> held = [];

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
    /// <summary>How often the player asked for help on this board.</summary>
    public int Hints { get; set; }
    public Placement this[int piece] => pieces[piece];
    public bool Solved => Full && Puzzle.Rings.All(ring => Dots(ring).Count > 1) && (Puzzle.Numbers.Count == 0 || Owners() is var owners && Puzzle.Numbers.All(number => Touching(owners, number.Key) == number.Value));
    /// <summary>Every piece is down. On a board with rings or numbers that is not always the solution.</summary>
    public bool Full => pieces.All(piece => piece.OnBoard);
    public int PlacedCount => pieces.Count(piece => piece.OnBoard);

    public IEnumerable<Square> CellsOf(int piece, Placement at) =>
        Puzzle.Pieces[piece].Oriented(at.Orientation).Select(cell => new Square(cell.Row + at.Row, cell.Column + at.Column));

    /// <summary>How the board was filled: every placed piece, first to last.</summary>
    public IReadOnlyList<ShapesStep> Steps => [.. order.Select(step => new ShapesStep(step.Piece, pieces[step.Piece], step.Ms))];

    /// <summary>The piece covering each board cell, or -1. With a count, the board as it was after that many steps.</summary>
    public int[,] Owners(int steps = int.MaxValue)
    {
        var owners = new int[Puzzle.Rows, Puzzle.Columns];
        for (var r = 0; r < Puzzle.Rows; r++) for (var c = 0; c < Puzzle.Columns; c++) owners[r, c] = -1;
        foreach (var (piece, _) in order.Take(steps))
            foreach (var cell in CellsOf(piece, pieces[piece])) owners[cell.Row, cell.Column] = piece;
        return owners;
    }

    /// <summary>The dots next to a ring, in the order their pieces went down. Two of them fill it. With a count, as it was after that many steps.</summary>
    public IReadOnlyList<(int Piece, Square At)> Dots(Square ring, int steps = int.MaxValue)
    {
        var dots = new List<(int Piece, Square At)>();
        foreach (var (piece, _) in order.Take(steps))
            if (DotOf(piece, pieces[piece]) is { } dot && Math.Abs(dot.Row - ring.Row) + Math.Abs(dot.Column - ring.Column) == 1) dots.Add((piece, dot));
        return dots;
    }

    /// <summary>How many different pieces touch the sides of a square.</summary>
    public static int Touching(int[,] owners, Square at) => Shapes.Neighbours(at, owners.GetLength(0), owners.GetLength(1)).Select(next => owners[next.Row, next.Column]).Where(owner => owner >= 0).Distinct().Count();

    /// <summary>The board square under a piece's dot, if it has one.</summary>
    public Square? DotOf(int piece, Placement at) => Puzzle.Pieces[piece].DotAt(at.Orientation) is { } dot ? new Square(dot.Row + at.Row, dot.Column + at.Column) : null;

    /// <summary>True when the piece fits there: inside the board, over no barrier, no ring and no other piece.</summary>
    public bool Fits(int piece, Placement at)
    {
        var owners = Owners();
        return CellsOf(piece, at).All(cell => cell.Row >= 0 && cell.Column >= 0 && cell.Row < Puzzle.Rows && cell.Column < Puzzle.Columns
            && !Puzzle.Blocked.Contains(cell) && !Puzzle.Rings.Contains(cell) && owners[cell.Row, cell.Column] is var owner && (owner < 0 || owner == piece));
    }

    public bool Place(int piece, int row, int column, long ms = 0) => Place(piece, pieces[piece] with { Row = row, Column = column }, ms);

    /// <summary>Puts a piece down, turned as given. The play time goes with it, for looking back at the order later.</summary>
    public bool Place(int piece, Placement at, long ms = 0)
    {
        if (!Fits(piece, at)) return false;
        Lift(piece);
        pieces[piece] = at;
        order.Add((piece, ms));
        Moves++;
        return true;
    }

    public void Remove(int piece)
    {
        if (!pieces[piece].OnBoard) return;
        Lift(piece);
        Moves++;
    }

    private void Lift(int piece)
    {
        pieces[piece] = pieces[piece] with { Row = -1, Column = -1 };
        order.RemoveAll(step => step.Piece == piece);
        held.Remove(piece);
    }

    /// <summary>A piece turned in the hand while it was dragged and not put down keeps its new turn in the tray.</summary>
    public void TurnTo(int piece, int orientation, int turns)
    {
        if (!pieces[piece].OnBoard) pieces[piece] = pieces[piece] with { Orientation = orientation };
        Turns += turns;
    }

    /// <summary>
    /// Turns or flips a piece. On the board it turns around the square it is held by; if something is in the way it moves by one
    /// square, and only if that does not help either does it go back to the tray.
    /// </summary>
    public bool Reorient(int piece, bool flip)
    {
        var current = pieces[piece];
        var orientation = flip ? Shapes.Flipped(current.Orientation) : Shapes.Turned(current.Orientation);
        Turns++;
        if (!current.OnBoard) { pieces[piece] = current with { Orientation = orientation }; return true; }
        if (!held.TryGetValue(piece, out var pivot))
        {
            var before = Puzzle.Pieces[piece].Held(current.Orientation);
            held[piece] = pivot = new(current.Row + before.Row, current.Column + before.Column);
        }
        var now = Puzzle.Pieces[piece].Held(orientation);
        foreach (var (row, column) in Nudges)
        {
            var next = new Placement(orientation, pivot.Row - now.Row + row, pivot.Column - now.Column + column);
            if (!Fits(piece, next)) continue;
            pieces[piece] = next;
            return true;
        }
        Lift(piece);
        pieces[piece] = pieces[piece] with { Orientation = orientation };
        return false;
    }

    // In place first, then one square up, left, right or down, then diagonally.
    private static readonly (int Row, int Column)[] Nudges = [(0, 0), (-1, 0), (0, -1), (0, 1), (1, 0), (-1, -1), (-1, 1), (1, -1), (1, 1)];

    public ShapesSave Save() => new(Puzzle.Seed, Puzzle.Level.ToString(), Daily, [.. pieces], ActiveMs, Moves, Turns, Shapes.Version, [.. Steps], Hints);

    public static ShapesGame? Restore(ShapesSave save)
    {
        if (save.Version != Shapes.Version || !Enum.TryParse<ShapesLevel>(save.Level, out var level)) return null;
        try
        {
            var puzzle = Shapes.FromSeed(save.Seed, level);
            if (save.Pieces.Length != puzzle.Pieces.Count) return null;
            var game = new ShapesGame(puzzle, save.Daily) { ActiveMs = Math.Max(0, save.ActiveMs), Moves = save.Moves, Turns = save.Turns, Hints = Math.Max(0, save.Hints) };
            for (var piece = 0; piece < save.Pieces.Length; piece++)
                game.pieces[piece] = new(Math.Clamp(save.Pieces[piece].Orientation, 0, 7), -1, -1);
            game.Replay(save.Steps ?? []);
            (game.Moves, game.Turns) = (save.Moves, save.Turns);
            return game;
        }
        catch (InvalidOperationException) { return null; }
    }

    /// <summary>A solved board rebuilt from a result on the server, so another device or another family member can look back at it. Null when the steps do not fill the board. Pass the board if it is already cut.</summary>
    public static ShapesGame? FromResult(ShapesResult result, ShapesPuzzle? board = null)
    {
        if (result.Steps is not { } steps || !Shapes.TryParseDaily(result.Seed, out _)) return null;
        board ??= Shapes.FromSeed(result.Seed, result.Level);
        if (board.Seed != result.Seed) return null;
        var game = new ShapesGame(board, true) { ActiveMs = result.ActiveMs, Hints = result.Hints };
        game.Replay(steps);
        (game.Moves, game.Turns) = (result.Moves, result.Turns);
        return game.Solved ? game : null;
    }

    // A step that does not fit (an edited save, or a board from another version) leaves its piece in the tray.
    private void Replay(IEnumerable<ShapesStep> steps)
    {
        foreach (var step in steps)
            if (step.Piece >= 0 && step.Piece < pieces.Length && step.At.Orientation is >= 0 and < 8 && !pieces[step.Piece].OnBoard)
                Place(step.Piece, step.At, Math.Max(0, step.Ms));
    }

    /// <summary>A board's result has the same id for everyone, so the server can find the whole family's results for it.</summary>
    public static string ResultId(string seed) => Convert.ToHexString(SHA256.HashData(Encoding.UTF8.GetBytes("shapes|" + seed))).ToLowerInvariant()[..32];

    /// <summary>The solved board for the server, in the same store the Fitness and Sudoku results use.</summary>
    public PendingFitness Result(DateTimeOffset when)
    {
        var data = new Dictionary<string, object>
        {
            ["seed"] = Puzzle.Seed, ["level"] = Puzzle.Level.ToString(), ["daily"] = Daily, ["active_ms"] = Math.Max(1, ActiveMs),
            ["moves"] = Math.Min(Moves, 5000), ["turns"] = Math.Min(Turns, 5000),
            ["steps"] = Steps.Select(step => new[] { step.Piece, step.At.Orientation, step.At.Row, step.At.Column, step.Ms }).ToArray()
        };
        if (Hints > 0) data["hints"] = Math.Min(Hints, 5000);
        return new PendingFitness(ResultId(Puzzle.Seed), "shapes", when.ToUnixTimeSeconds(), JsonSerializer.Serialize(data));
    }
}
