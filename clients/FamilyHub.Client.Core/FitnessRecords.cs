using System.Text.Json;

namespace FamilyHub.Client.Core;

/// <summary>
/// One logged set. Warmup sets are kept in the record but left out of progress calculations. Seconds is how long the set
/// took when it was timed and At is when it was logged, so a record carries its exact date and time; zero reps is a failed lift.
/// In a timed exercise (LiftLog.InSeconds) Reps and the goal's reps are seconds.
/// Goal is what the plan asked for; null when nothing was planned for the set or it was logged before 20 December 2026.
/// </summary>
public sealed record LoggedSet(double Kg, int Reps, int Rir, bool Warmup, int? Seconds = null, DateTimeOffset? At = null, SetGoal? Goal = null)
{
    public LiftSet ToLiftSet() => new(Kg, Reps, Rir);
}

/// <summary>The planned weight and reps of one set. A range such as 8 to 10 reps has a MaxReps; every count inside it is as planned.</summary>
public sealed record SetGoal(double Kg, int Reps, int? MaxReps = null);

/// <summary>One exercise performed in one session ("lift" entry). Day is the workout it belonged to, such as "push" (PlanEngine.Focus).</summary>
public sealed record LiftLog(DateTimeOffset When, string Exercise, IReadOnlyList<LoggedSet> Sets, string? Note = null, bool Strong = false, bool Light = false, string? Day = null, HeartStats? Heart = null, bool Timed = false, IReadOnlyList<HeartPoint>? HeartLine = null)
{
    /// <summary>Whether Reps holds seconds. Timed marks it; holds logged before the mark existed were always in seconds.</summary>
    public bool InSeconds => Timed || ExerciseCatalog.Named(Exercise) is { Hold: true, OnceCounted: false };
    public IReadOnlyList<LoggedSet> Working => Sets.Where(set => !set.Warmup).ToList();
}

/// <summary>A finished cardio run ("cardio" entry).</summary>
public sealed record CardioRun(DateTimeOffset When, string Name, int Seconds, double Kcal, double Kg, bool StoppedEarly, HeartStats? Heart = null, IReadOnlyList<HeartPoint>? HeartLine = null);

public static class FitnessRecords
{
    public static LiftLog ToLiftLog(this FitnessEntry entry) => new(entry.When, entry.Data.GetProperty("exercise").GetString()!,
        entry.Data.GetProperty("sets").EnumerateArray().Select(set => new LoggedSet(
            set.GetProperty("kg").GetDouble(), set.GetProperty("reps").GetInt32(), set.GetProperty("rir").GetInt32(),
            set.GetProperty("warmup").GetBoolean(),
            set.TryGetProperty("seconds", out var seconds) ? seconds.GetInt32() : null,
            set.TryGetProperty("at", out var at) ? DateTimeOffset.FromUnixTimeSeconds(at.GetInt64()) : null,
            set.TryGetProperty("goal_kg", out var goalKg) && set.TryGetProperty("goal_reps", out var goalReps)
                ? new SetGoal(goalKg.GetDouble(), goalReps.GetInt32(), set.TryGetProperty("goal_max", out var goalMax) ? goalMax.GetInt32() : null) : null)).ToList(),
        entry.Data.TryGetProperty("note", out var note) ? note.GetString() : null,
        entry.Data.TryGetProperty("strong", out var strong) && strong.GetBoolean(),
        entry.Data.TryGetProperty("light", out var light) && light.GetBoolean(),
        entry.Data.TryGetProperty("day", out var day) ? day.GetString() : null, Heart(entry.Data),
        entry.Data.TryGetProperty("timed", out var timed) && timed.GetBoolean(), HeartLine(entry.Data));

    static HeartStats? Heart(JsonElement data) => data.TryGetProperty("bpm_avg", out var average) && data.TryGetProperty("bpm_max", out var max)
        ? new(average.GetInt32(), max.GetInt32()) : null;

    // Seconds and beats in turn; 0 beats mark a gap before the next point.
    static IReadOnlyList<HeartPoint>? HeartLine(JsonElement data)
    {
        if (!data.TryGetProperty("bpm_line", out var line)) return null;
        var (points, gap) = (new List<HeartPoint>(), false);
        foreach (var pair in line.EnumerateArray().Select(number => number.GetInt32()).Chunk(2))
        {
            if (pair[1] > 0) points.Add(new(pair[0], pair[1], gap));
            gap = pair[1] == 0;
        }
        return points.Count == 0 ? null : points;
    }

    static void AddHeart(Dictionary<string, object> data, HeartStats? heart, IReadOnlyList<HeartPoint>? line)
    {
        if (heart is null) return;
        (data["bpm_avg"], data["bpm_max"]) = (heart.Average, heart.Max);
        if (line is { Count: > 0 }) data["bpm_line"] = line.SelectMany(point => point.Break
            ? new[] { (int)point.Second, 0, (int)point.Second, point.Bpm } : [(int)point.Second, point.Bpm]).ToList();
    }

    public static CardioProgram ToCardioProgram(this FitnessEntry entry) => new(entry.Data.GetProperty("name").GetString()!,
        entry.Data.GetProperty("blocks").EnumerateArray().Select(block => new CardioBlock(block.GetProperty("seconds").GetInt32(),
            block.GetProperty("kmh").GetDouble(), block.GetProperty("incline").GetDouble(),
            block.TryGetProperty("repeats", out var repeats) ? repeats.GetInt32() : 1)).ToList());

    public static CardioRun ToCardioRun(this FitnessEntry entry) => new(entry.When, entry.Data.GetProperty("name").GetString()!,
        entry.Data.GetProperty("seconds").GetInt32(), entry.Data.GetProperty("kcal").GetDouble(), entry.Data.GetProperty("kg").GetDouble(),
        entry.Data.GetProperty("stoppedEarly").GetBoolean(), Heart(entry.Data), HeartLine(entry.Data));

    /// <summary>The same id replaces an earlier save, so a retry or a re-saved session stays one entry.</summary>
    public static PendingFitness Lift(LiftLog log, string? id = null)
    {
        var data = new Dictionary<string, object>
        {
            ["exercise"] = log.Exercise.Trim(),
            ["sets"] = log.Sets.Select(SetData).ToList()
        };
        if (!string.IsNullOrWhiteSpace(log.Note)) data["note"] = log.Note.Trim();
        if (log.Strong) data["strong"] = true;
        if (log.Light) data["light"] = true;
        if (log.Timed) data["timed"] = true;
        if (log.Day is { } day) data["day"] = day;
        AddHeart(data, log.Heart, log.HeartLine);
        return new(id ?? PendingFitness.NewId(), "lift", log.When.ToUnixTimeSeconds(), JsonSerializer.Serialize(data));
    }

    static Dictionary<string, object> SetData(LoggedSet set)
    {
        var data = new Dictionary<string, object> { ["kg"] = set.Kg, ["reps"] = set.Reps, ["rir"] = set.Rir, ["warmup"] = set.Warmup };
        if (set.Seconds is { } seconds) data["seconds"] = Math.Clamp(seconds, 1, 3600);
        if (set.At is { } at) data["at"] = at.ToUnixTimeSeconds();
        if (set.Goal is { } goal)
        {
            (data["goal_kg"], data["goal_reps"]) = (goal.Kg, goal.Reps);
            if (goal.MaxReps is { } most && most > goal.Reps) data["goal_max"] = most;
        }
        return data;
    }

    /// <summary>Pass the program's existing id when it is edited, so the server replaces it.</summary>
    public static PendingFitness Program(CardioProgram program, DateTimeOffset created, string? id = null) => new(id ?? PendingFitness.NewId(), "program",
        created.ToUnixTimeSeconds(), JsonSerializer.Serialize(new Dictionary<string, object>
        {
            ["name"] = program.Name.Trim(),
            ["blocks"] = program.Blocks.Select(block => block.Repeats > 1
                ? new Dictionary<string, object> { ["seconds"] = block.Seconds, ["kmh"] = block.SpeedKmh, ["incline"] = block.InclinePercent, ["repeats"] = block.Repeats }
                : new Dictionary<string, object> { ["seconds"] = block.Seconds, ["kmh"] = block.SpeedKmh, ["incline"] = block.InclinePercent }).ToList()
        }));

    public static PendingFitness Cardio(CardioRun run, string? id = null)
    {
        var data = new Dictionary<string, object>
        {
            ["name"] = run.Name.Trim(), ["seconds"] = run.Seconds, ["kcal"] = run.Kcal, ["kg"] = run.Kg, ["stoppedEarly"] = run.StoppedEarly
        };
        AddHeart(data, run.Heart, run.HeartLine);
        return new(id ?? PendingFitness.NewId(), "cardio", run.When.ToUnixTimeSeconds(), JsonSerializer.Serialize(data));
    }
}
