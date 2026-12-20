namespace FamilyHub.Client.Core;

public sealed class WorkoutSession
{
    public const double MaxWeightKg = 500;
    public const int MaxReps = 100;
    public const int MaxRirChoice = 5;

    readonly LiftEngine engine;
    readonly double? previousMax;
    readonly bool planned;
    readonly List<LoggedSet> sets = [];
    readonly List<LiftSet> working = [];
    readonly IReadOnlyList<LiftSet> warmups;
    int warmupIndex;
    SetTarget next;

    /// <param name="plan">The day's plan for this exercise (reps and number of sets); the default engine otherwise.</param>
    public WorkoutSession(string exercise, double startKg, double? previousMax, DateTimeOffset started, LiftEngine? plan = null)
    {
        engine = plan ?? new();
        planned = plan is not null;
        PlannedKg = startKg;
        Exercise = exercise.Trim();
        if (Exercise.Length is < 1 or > 60) throw new ArgumentOutOfRangeException(nameof(exercise));
        if (!ValidWeight(startKg)) throw new ArgumentOutOfRangeException(nameof(startKg));
        if (previousMax is { } estimate && (!double.IsFinite(estimate) || estimate < 0))
            throw new ArgumentOutOfRangeException(nameof(previousMax));
        Started = started;
        this.previousMax = previousMax;
        next = new(startKg, engine.TargetReps, engine.TargetRir);
        warmups = engine.Warmups(startKg);
    }

    public string Exercise { get; }
    public DateTimeOffset Started { get; }
    public IReadOnlyList<LoggedSet> Sets => sets;
    public IReadOnlyList<LiftSet> Warmups => warmups;
    public bool IsWarmup => warmupIndex < warmups.Count;
    public bool IsFinished { get; private set; }
    public int SetNumber => IsWarmup ? warmupIndex + 1 : working.Count + 1;
    public SetTarget? Target => IsFinished ? null : IsWarmup
        ? new(warmups[warmupIndex].WeightKg, warmups[warmupIndex].Reps, warmups[warmupIndex].Rir)
        : next;

    public static bool ValidWeight(double kg) => double.IsFinite(kg) && kg is >= 0 and <= MaxWeightKg;
    public static double SuggestedStart(double estimate) => Math.Min(MaxWeightKg, new LiftEngine().First(estimate).WeightKg);

    public bool SkipWarmup()
    {
        if (IsFinished || !IsWarmup) return false;
        warmupIndex++;
        return true;
    }

    public int PlannedSets => engine.MaxSets;
    /// <summary>The weight planned for every working set, before any set changed it.</summary>
    public double PlannedKg { get; }
    /// <summary>Working sets logged so far.</summary>
    public int WorkingDone => working.Count;

    public bool Log(double kg, int reps, int rir, int? seconds = null, DateTimeOffset? at = null)
    {
        if (IsFinished || !ValidWeight(kg) || reps is < 0 or > MaxReps || rir is < 0 or > MaxRirChoice) return false;
        var logged = new LoggedSet(kg, reps, reps == 0 ? 0 : rir, IsWarmup, seconds is > 0 ? Math.Min(seconds.Value, 3600) : null, at);
        sets.Add(logged);
        if (SkipWarmup()) return true;

        var latest = logged.ToLiftSet();
        working.Add(latest);
        // A plan shows its number of sets, so all of them are done: a tired set lowers the weight, never the count.
        if (planned ? working.Count >= engine.MaxSets : engine.ShouldStop(working)) return Finish();

        next = engine.Next(latest, previousMax);
        // One try a session at the next weight when "5+" hides how strong the lifter is; a miss there steps straight back.
        if (working.Count == 1 && engine.Probe(latest, previousMax)) next = next with { WeightKg = engine.Up(latest.WeightKg) };
        var limit = rir == 0 ? kg : MaxWeightKg;
        next = next with { WeightKg = Math.Min(next.WeightKg, limit) };
        return true;
    }

    public bool Finish()
    {
        if (sets.Count == 0) return false;
        IsFinished = true;
        return true;
    }

    public LiftLog Result(string? note = null)
    {
        if (!IsFinished) throw new InvalidOperationException("Finish the workout before saving it.");
        if (note?.Length > 200) throw new ArgumentOutOfRangeException(nameof(note));
        return new(Started, Exercise, sets.ToArray(), note);
    }
}
