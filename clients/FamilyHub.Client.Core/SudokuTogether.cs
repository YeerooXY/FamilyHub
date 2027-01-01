namespace FamilyHub.Client.Core;

/// <summary>Someone at a shared Sudoku: invited, joined or left, on the board right now, and the square they are at (-1: none).</summary>
public sealed record TogetherPlayer(string Id, string State, bool Here, int At);

/// <summary>A shared Sudoku as the server has it. By holds for each square the place of its writer in Players, or a dot.</summary>
public sealed record TogetherSnapshot(string Id, string Level, string Seed, string Givens, string Solution, string Values, string By, int[] Notes,
    int Revision, long Ms, bool Solved, IReadOnlyList<TogetherPlayer> Players)
{
    public bool Sound => Id is { Length: > 0 } && Values is { Length: Sudoku.Cells } && By is { Length: Sudoku.Cells } && Notes is { Length: Sudoku.Cells }
        && Givens is { Length: Sudoku.Cells } && Solution is { Length: Sudoku.Cells } && Players is { Count: > 0 and <= SudokuTogether.Players } && Enum.TryParse<SudokuLevel>(Level, out _);
}

/// <summary>One square as someone leaves it. Notes: bits 1 to 9 on an empty square; Sudoku.Unsure on a number its writer is not sure of. By names the writer when an undo gives a number back to somebody else.</summary>
public sealed record TogetherMove(int Cell, string Value, int Notes, int? By = null);

public sealed record TogetherRow(string Id, string Level, string Values, long Ms, bool Joined, IReadOnlyList<string> Players);
public sealed record TogetherList(IReadOnlyList<string> Here, IReadOnlyList<TogetherRow> Boards);
public sealed record TogetherInvite(string Id, string By, string Level);
public sealed record TogetherInvites(IReadOnlyList<TogetherInvite> Invites);

public sealed partial class FamilyHubApi
{
    private const string Together = "/api/sudoku/together";

    public Task<TogetherList> GetTogetherAsync(CancellationToken token) => RequestJsonAsync<TogetherList>(HttpMethod.Get, Together, cancellationToken: token);
    public Task<TogetherInvites> GetTogetherInvitesAsync(CancellationToken token) =>
        RequestJsonAsync<TogetherInvites>(HttpMethod.Get, Together + "/invites", cancellationToken: token, background: true);
    public Task<TogetherSnapshot> StartTogetherAsync(SudokuPuzzle puzzle, IEnumerable<string> guests, CancellationToken token) =>
        RequestJsonAsync<TogetherSnapshot>(HttpMethod.Post, Together, new { level = puzzle.Level.ToString(), seed = puzzle.Seed, givens = puzzle.Givens, solution = puzzle.Solution, guests }, token);
    public Task<TogetherSnapshot> JoinTogetherAsync(string id, CancellationToken token) =>
        RequestJsonAsync<TogetherSnapshot>(HttpMethod.Post, Together + "/" + id + "/join", new { }, token);
    public Task LeaveTogetherAsync(string id, CancellationToken token) => RequestJsonAsync(HttpMethod.Delete, Together + "/" + id, new { }, token);
    public Task<TogetherSnapshot> SeeTogetherAsync(string id, int at, CancellationToken token) =>
        RequestJsonAsync<TogetherSnapshot>(HttpMethod.Get, Together + "/" + id + "?at=" + at, cancellationToken: token, background: true);
    public Task<TogetherSnapshot> WriteTogetherAsync(string id, int at, IReadOnlyList<TogetherMove> moves, CancellationToken token) =>
        RequestJsonAsync<TogetherSnapshot>(HttpMethod.Post, Together + "/" + id + "/moves", new { at, moves = moves.Select(move => move.By is { } by
            ? (object)new { move.Cell, move.Value, move.Notes, by } : new { move.Cell, move.Value, move.Notes }) }, token);
}

/// <summary>
/// A shared board on one device: what the server last said, with the moves on their way laid over it, so a number stands at once and
/// numbers of the others come in around it. Undo and the checkpoint take back only what this person wrote and nobody changed since.
/// </summary>
public sealed class SudokuTogether
{
    public const int Players = 4;
    private sealed record Square(char Value, char By, int Notes);
    private sealed record Step(int Cell, Square Before, Square After);

    private readonly List<TogetherMove> waiting = [];
    private readonly List<List<Step>> steps = [];
    private int? checkpoint;

    public SudokuTogether(TogetherSnapshot snapshot, string user)
    {
        if (!snapshot.Sound) throw new InvalidDataException("The shared Sudoku could not be read.");
        Snapshot = snapshot;
        Me = Math.Max(0, snapshot.Players.ToList().FindIndex(player => player.Id == user));
        Puzzle = new(snapshot.Givens, snapshot.Solution, Enum.Parse<SudokuLevel>(snapshot.Level), snapshot.Seed);
        Lay();
    }

    public TogetherSnapshot Snapshot { get; private set; }
    public SudokuPuzzle Puzzle { get; }
    /// <summary>The place of this person in the list of players, which is also their colour.</summary>
    public int Me { get; }
    public char[] Values { get; private set; } = [];
    public char[] By { get; private set; } = [];
    public int[] Notes { get; private set; } = [];
    public bool Solved => Snapshot.Solved;
    public IReadOnlyList<TogetherMove> Waiting => waiting;
    public bool CanUndo => steps.Count > 0;
    public bool HasCheckpoint => checkpoint is not null;
    public bool AtCheckpoint => checkpoint == steps.Count;
    public int? Writer(int cell) => By[cell] is >= '0' and < (char)('0' + Players) and var by && by - '0' < Snapshot.Players.Count ? by - '0' : null;
    /// <summary>How many numbers each player has on the board.</summary>
    public int Count(int player) => By.Count(by => by == '0' + player);

    /// <summary>The server's answer. The first `sent` waiting moves are in it; a late answer changes nothing. Returns the squares others changed.</summary>
    public IReadOnlyList<int> Receive(TogetherSnapshot snapshot, int sent = 0)
    {
        waiting.RemoveRange(0, Math.Min(sent, waiting.Count));
        if (snapshot.Id != Snapshot.Id || !snapshot.Sound || snapshot.Revision < Snapshot.Revision) { Lay(); return []; }
        var (values, by) = (Values, By);
        Snapshot = snapshot;
        Lay();
        return [.. Enumerable.Range(0, Sudoku.Cells).Where(cell => Values[cell] != values[cell] && Values[cell] != '0' && By[cell] != '0' + Me)];
    }

    private Square At(int cell) => new(Values[cell], By[cell], Notes[cell]);

    private void Lay()
    {
        (Values, By, Notes) = (Snapshot.Values.ToCharArray(), Snapshot.By.ToCharArray(), [.. Snapshot.Notes]);
        foreach (var move in waiting) Set(move);
    }

    // As the server does it: a number belongs to its writer, and writing the same number again changes nothing.
    private void Set(TogetherMove move)
    {
        if (Snapshot.Givens[move.Cell] != '0') return;
        var value = move.Value[0];
        By[move.Cell] = value == '0' ? '.' : Values[move.Cell] != value || By[move.Cell] == '.' ? (char)('0' + (move.By ?? Me)) : By[move.Cell];
        Values[move.Cell] = value;
        Notes[move.Cell] = move.Notes;
    }

    /// <summary>Changes squares as one step for Undo.</summary>
    public void Write(IEnumerable<(int Cell, char Value, int Notes)> moves)
    {
        if (Solved) return;
        var step = new List<Step>();
        foreach (var (cell, value, notes) in moves)
        {
            if (Snapshot.Givens[cell] != '0') continue;
            var before = At(cell);
            var move = new TogetherMove(cell, value.ToString(), notes);
            Set(move);
            if (At(cell) == before) continue;
            waiting.Add(move);
            step.Add(new(cell, before, At(cell)));
        }
        if (step.Count > 0) steps.Add(step);
    }

    /// <summary>Takes back this person's last step that still stands. Returns the square it began in, or null.</summary>
    public int? Undo() => Undo(0);

    private int? Undo(int floor)
    {
        while (!Solved && steps.Count > floor)
        {
            var step = steps[^1];
            steps.RemoveAt(steps.Count - 1);
            if (steps.Count < checkpoint) checkpoint = null;
            var undone = false;
            foreach (var (cell, before, after) in step)
            {
                if (At(cell) != after) continue; // somebody else wrote here since
                var move = new TogetherMove(cell, before.Value.ToString(), before.Notes, before.By == '.' || before.By == '0' + Me ? null : before.By - '0');
                Set(move);
                waiting.Add(move);
                undone = true;
            }
            if (undone) return step[0].Cell;
        }
        return null;
    }

    /// <summary>Sets a checkpoint for this person's own numbers, or takes it away while nothing was written after it.</summary>
    public void ToggleCheckpoint() => checkpoint = AtCheckpoint ? null : steps.Count;

    /// <summary>Takes back everything this person wrote since the checkpoint.</summary>
    public int? GoBack()
    {
        if (checkpoint is not { } mark) return null;
        int? first = null;
        while (Undo(mark) is { } cell) first = cell;
        return first;
    }
}
