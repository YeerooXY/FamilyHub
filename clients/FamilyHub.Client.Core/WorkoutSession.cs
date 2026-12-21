namespace FamilyHub.Client.Core;

public sealed class WorkoutSession
{
    public const double MaxWeightKg = 500;
    public const int MaxReps = 100;
    /// <summary>The longest timed set, in seconds.</summary>
    public const int MaxSeconds = 600;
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
    /// <param name="timed">Sets are timed: reps are seconds, there are no warm-ups and the weight only drops after a set well short of its time.</param>
    public WorkoutSession(string exercise, double startKg, double? previousMax, DateTimeOffset started, LiftEngine? plan = null, bool timed = false)
    {
        Timed = timed;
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
        next = new(startKg, engine.TargetReps, timed ? 0 : engine.TargetRir);
        warmups = timed ? [] : engine.Warmups(startKg);
    }

    public string Exercise { get; }
    public bool Timed { get; }
    int Most => Timed ? MaxSeconds : MaxReps;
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
        if (IsFinished || !ValidWeight(kg) || reps < 0 || reps > Most || rir is < WorkoutMoments.Failure or > MaxRirChoice) return false;
        var goal = IsWarmup ? new SetGoal(warmups[warmupIndex].WeightKg, warmups[warmupIndex].Reps) : planned ? PlannedGoal : null;
        var logged = new LoggedSet(kg, reps, reps == 0 ? WorkoutMoments.Failure : rir, IsWarmup, seconds is > 0 ? Math.Min(seconds.Value, 3600) : null, at, goal);
        sets.Add(logged);
        if (logged.Warmup && reps > 0)
        {
            // A warm-up that went better than its ramp (more reps, or heavier) raises the first working weight when it shows the
            // lifter is stronger than planned (owner, 21 Dec 2026: a 7.5 kg x 12 warm-up before 7.5 kg x 8 working sets).
            var shown = engine.WeightFor(LiftEngine.EstimatedMax(new LiftSet(kg, reps, 2)), engine.TargetReps, engine.TargetRir);
            // A warm-up at the working weight or above, for the working reps, means the working weight is too light: go one step up.
            if (kg >= next.WeightKg - 1e-9 && reps >= engine.TargetReps) shown = Math.Max(shown, engine.Up(kg));
            if (working.Count == 0 && shown > next.WeightKg + 1e-9) next = next with { WeightKg = Math.Min(shown, MaxWeightKg) };
        }
        if (SkipWarmup()) return true;

        var latest = logged.ToLiftSet();
        working.Add(latest);
        // A plan shows its number of sets, so all of them are done: a tired set lowers the weight, never the count.
        if (planned ? working.Count >= engine.MaxSets : engine.ShouldStop(working)) return Finish();

        Aim(latest);
        return true;
    }

    /// <summary>The weight and reps the day's plan asks of every working set.</summary>
    public SetGoal PlannedGoal => new(PlannedKg, engine.TargetReps);

    void Aim(LiftSet latest)
    {
        if (Timed)
        {
            next = new(latest.Reps < engine.TargetReps * TimedSets.ShortShare && latest.WeightKg > 0 ? engine.Lighter(latest.WeightKg) : latest.WeightKg, engine.TargetReps, 0);
            return;
        }
        var asked = next;
        next = engine.Next(latest, previousMax);
        // A try at the next weight whenever "5+" hides how strong the lifter is; a miss there steps straight back, and that weight
        // is not tried again in the same session.
        if (engine.Probe(latest, previousMax) && engine.Up(latest.WeightKg) is var up
            && !working.Any(set => Math.Abs(set.WeightKg - up) < 1e-9 && (set.Reps < engine.TargetReps || set.Rir < 0)))
            next = next with { WeightKg = up };
        // Failing a rep more than once wears the lifter out: besides the lighter weight, ask only for the reps the last set reached.
        if (latest.Rir < 0 && latest.Reps > 0 && working.Count(set => set.Rir < 0) >= 2)
            next = next with { Reps = Math.Clamp(latest.Reps, 1, next.Reps) };
        // A big jump in weight (2.5 kg to 5 kg doubles the effort) asks for fewer reps first, in proportion to the jump
        // (owner, 21 Dec 2026). Acing that lighter ask (the reps done with reps to spare) keeps the weight and climbs back toward the
        // full reps instead of dropping the weight as a miss would.
        var reserve = LiftProgression.Reserve(latest.Rir);
        if (asked.Reps < engine.TargetReps && Math.Abs(latest.WeightKg - asked.WeightKg) < 1e-9 && latest.Reps >= asked.Reps && reserve >= engine.TargetRir
            && next.WeightKg < latest.WeightKg + 1e-9)
        {
            var spare = (int)Math.Floor(latest.Reps - asked.Reps + reserve - engine.TargetRir);
            next = new(latest.WeightKg, Math.Min(engine.TargetReps, latest.Reps + 1 + Math.Max(0, spare)), engine.TargetRir);
        }
        else if (latest.WeightKg > 0 && next.WeightKg > latest.WeightKg * 1.15 + 1e-9)
            next = next with { Reps = Math.Clamp((int)Math.Round(Math.Max(latest.Reps, 1) * latest.WeightKg / next.WeightKg), Math.Min(3, next.Reps), next.Reps) };
        var limit = latest.Rir <= 0 ? latest.WeightKg : MaxWeightKg;
        next = next with { WeightKg = Math.Min(next.WeightKg, limit) };
    }

    /// <summary>Corrects a logged set. It keeps its time and goal; correcting the latest working set also changes the next target.</summary>
    public bool Edit(int index, double kg, int reps, int rir)
    {
        if (index < 0 || index >= sets.Count || !ValidWeight(kg) || reps < 0 || reps > Most || rir is < WorkoutMoments.Failure or > MaxRirChoice) return false;
        sets[index] = sets[index] with { Kg = kg, Reps = reps, Rir = reps == 0 ? WorkoutMoments.Failure : rir };
        if (sets[index].Warmup) return true;
        var at = sets.Take(index).Count(set => !set.Warmup);
        working[at] = sets[index].ToLiftSet();
        if (at == working.Count - 1 && !IsFinished) Aim(working[at]);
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
        return new(Started, Exercise, sets.ToArray(), note, Timed: Timed);
    }
}
