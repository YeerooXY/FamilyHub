using System.Security.Cryptography;
using System.Text;
using System.Text.Json;

namespace FamilyHub.Client.Core;

/// <summary>A game as saved on the device. Retry: the board was solved before and is played again for fewer moves.</summary>
public sealed record ToppleSave(string Seed, string Level, bool Daily, string Path, long ActiveMs, int Version, bool Retry = false);

/// <summary>Where the block is after one move. Fell: the move went over the edge, so the block is back where it stood.</summary>
public readonly record struct ToppleStep(ToppleState At, ToppleMove Move, bool Fell);

// One game of Topple. The moves are all there is to keep: the same moves on the same board always end in the same place.
public sealed class ToppleGame(ToppleBoard board, bool daily)
{
    public const int MostMoves = 2000;
    private const string Letters = "URDL";
    private readonly List<ToppleStep> steps = [];

    public ToppleBoard Board { get; } = board;
    public bool Daily { get; } = daily;
    public bool Retry { get; private set; }
    public long ActiveMs { get; set; }
    public ToppleState At { get; private set; } = board.Start;
    public IReadOnlyList<ToppleStep> Steps => steps;
    public int Moves => steps.Count;
    public bool Solved => Board.Solved(At);
    public string Path => PathOf(steps.Select(step => step.Move));
    public static string PathOf(IEnumerable<ToppleMove> moves) => string.Concat(moves.Select(move => Letters[(int)move]));

    /// <summary>Tips the block. A fall counts as a move and puts the block back; null when the board is solved or the game is far too long.</summary>
    public ToppleStep? Tip(ToppleMove move)
    {
        if (Solved || steps.Count >= MostMoves) return null;
        var next = Board.After(At, move);
        At = next ?? At;
        steps.Add(new(At, move, next is null));
        return steps[^1];
    }

    /// <summary>Back to the first tile with no moves. After a solve the time starts again as well.</summary>
    public void StartOver()
    {
        if (Solved) { Retry = true; ActiveMs = 0; }
        steps.Clear();
        At = Board.Start;
    }

    public ToppleSave Save() => new(Board.Seed, Board.Level.ToString(), Daily, Path, ActiveMs, Topple.Version, Retry);

    public static ToppleGame? Restore(ToppleSave save)
    {
        if (save.Version != Topple.Version || !Enum.TryParse<ToppleLevel>(save.Level, out var level)) return null;
        var board = Topple.FromSeed(save.Seed, level);
        return Replay(board, save.Daily, save.Path, save.ActiveMs) is { } game ? game.With(save.Retry) : null;
    }

    private ToppleGame With(bool retry) { Retry = retry; return this; }

    /// <summary>A game rebuilt from its moves, or null when they do not belong to this board.</summary>
    public static ToppleGame? Replay(ToppleBoard board, bool daily, string path, long activeMs)
    {
        var game = new ToppleGame(board, daily) { ActiveMs = Math.Max(0, activeMs) };
        foreach (var letter in path)
            if (Letters.IndexOf(letter) is var move && (move < 0 || game.Tip((ToppleMove)move) is null)) return null;
        return game;
    }

    /// <summary>A solved board from a result on the server; null when its moves do not solve this board.</summary>
    public static ToppleGame? FromResult(ToppleResult result, ToppleBoard board) =>
        result.Seed == board.Seed && Replay(board, result.Daily, result.Path, result.ActiveMs) is { Solved: true } game ? game : null;

    /// <summary>A board's result has the same id for everyone, so the server can find the whole family's results for it.</summary>
    public static string ResultId(string seed) => Convert.ToHexString(SHA256.HashData(Encoding.UTF8.GetBytes("topple|" + seed))).ToLowerInvariant()[..32];

    public ToppleResult Result(DateTimeOffset when) => new(Board.Seed, Board.Level, Daily, Math.Max(1, ActiveMs), Board.Best, Path, when);
}

/// <summary>One solved Topple board as saved on the server.</summary>
public sealed record ToppleResult(string Seed, ToppleLevel Level, bool Daily, long ActiveMs, int Best, string Path, DateTimeOffset When)
{
    public int Moves => Path.Length;

    /// <summary>Fewer moves win; with as many moves, the shorter time.</summary>
    public bool Beats(ToppleResult other) => Moves != other.Moves ? Moves < other.Moves : ActiveMs < other.ActiveMs;

    public PendingFitness Pending() => new(ToppleGame.ResultId(Seed), "topple", When.ToUnixTimeSeconds(), JsonSerializer.Serialize(new Dictionary<string, object>
    {
        ["seed"] = Seed, ["level"] = Level.ToString(), ["daily"] = Daily, ["active_ms"] = ActiveMs, ["best"] = Best, ["path"] = Path
    }));

    public static ToppleResult? From(FitnessEntry entry)
    {
        if (entry.Kind != "topple") return null;
        try
        {
            var data = entry.Data;
            return Enum.TryParse<ToppleLevel>(data.GetProperty("level").GetString(), out var level)
                ? new(data.GetProperty("seed").GetString() ?? "", level, data.GetProperty("daily").GetBoolean(), data.GetProperty("active_ms").GetInt64(),
                    data.GetProperty("best").GetInt32(), data.GetProperty("path").GetString() ?? "", entry.When)
                : null;
        }
        catch (Exception error) when (error is KeyNotFoundException or InvalidOperationException or FormatException) { return null; }
    }
}

/// <summary>Boards solved at one level, how many of them in the fewest moves, and the best time.</summary>
public sealed record ToppleLevelStats(ToppleLevel Level, int Solved, int Fewest, long? BestMs);

/// <summary>Totals for the statistics dialog.</summary>
public sealed record ToppleStatistics(int Solved, int Fewest, int CurrentStreak, int LongestStreak, IReadOnlyList<ToppleLevelStats> Levels)
{
    public static ToppleStatistics From(IReadOnlyCollection<ToppleResult> results, DateOnly today)
    {
        var levels = Enum.GetValues<ToppleLevel>().Select(level =>
        {
            var at = results.Where(result => (result.Level == ToppleLevel.Hard && HardBoards.Has(result.Seed) ? ToppleLevel.Impossible : result.Level) == level).ToList();
            return new ToppleLevelStats(level, at.Count, at.Count(result => result.Moves <= result.Best), at.Count == 0 ? null : at.Min(result => result.ActiveMs));
        }).ToList();
        var streaks = DailyStreaks.Of(results.Where(result => result.Daily).Select(result => result.Seed), today);
        return new(results.Count, levels.Sum(level => level.Fewest), streaks.Current, streaks.Longest, levels);
    }
}
