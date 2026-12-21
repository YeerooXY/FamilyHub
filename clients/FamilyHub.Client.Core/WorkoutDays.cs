namespace FamilyHub.Client.Core;

/// <summary>One exercise of a past workout, with its saved entry's id so a set can be corrected.</summary>
public sealed record DayExercise(string Id, LiftLog Log, Exercise? Exercise, IReadOnlyList<GradedSet> Sets)
{
    public bool HasRecord => Sets.Any(set => set.Outcome == SetOutcome.Record);
    /// <summary>Weight times reps; none for a timed exercise.</summary>
    public double VolumeKg => Log.InSeconds ? 0 : Log.Working.Sum(set => set.Kg * set.Reps);
    /// <summary>The heaviest working set, with the most reps done at it; null when every set failed.</summary>
    public LoggedSet? Top => Log.Working.Where(set => set.Reps > 0).OrderByDescending(set => set.Kg).ThenByDescending(set => set.Reps).FirstOrDefault();
}

/// <summary>Everything lifted on one date: the workout's name (PlanEngine.Focus) and its exercises in the order they were done.</summary>
public sealed record WorkoutDay(DateOnly Date, string Focus, IReadOnlyList<DayExercise> Exercises)
{
    public int Sets => Exercises.Sum(item => item.Log.Working.Count);
    public double VolumeKg => Exercises.Sum(item => item.VolumeKg);
    public bool HasRecord => Exercises.Any(item => item.HasRecord);

    /// <summary>The day's heart rate from the exercises that have one, each counted by how long it took; null when none has.</summary>
    public HeartStats? Heart
    {
        get
        {
            var measured = Exercises.Where(item => item.Log.Heart is not null).Select(item => (Heart: item.Log.Heart!,
                Seconds: Math.Max(1, ((item.Log.Sets[^1].At ?? item.Log.When) - item.Log.When).TotalSeconds))).ToList();
            return measured.Count == 0 ? null : new((int)Math.Round(measured.Sum(item => item.Heart.Average * item.Seconds) / measured.Sum(item => item.Seconds)),
                measured.Max(item => item.Heart.Max));
        }
    }

    /// <summary>From the first set's start to the last set; null when the sets have no times, such as an imported log.</summary>
    public int? Minutes
    {
        get
        {
            var sets = Exercises.SelectMany(item => item.Log.Sets).Where(set => set.At is not null).OrderBy(set => set.At).ToList();
            return sets.Count < 2 ? null : (int)Math.Max(1, Math.Round(((sets[^1].At!.Value - sets[0].At!.Value).TotalSeconds + (sets[0].Seconds ?? 0)) / 60));
        }
    }
}

/// <summary>What the plan asks for next to the last time this exercise was done. New: it has never been logged.</summary>
public sealed record PlanChange(bool New, double Kg = 0, int Reps = 0, int Sets = 0)
{
    public bool Same => !New && Math.Abs(Kg) < 0.01 && Reps == 0 && Sets == 0;
}

public static class WorkoutDays
{
    /// <summary>Past workouts, newest first. Colours and records follow what was known at the time: the lifts up to that day.</summary>
    public static IReadOnlyList<WorkoutDay> Group(IEnumerable<FitnessEntry> entries)
    {
        var lifts = entries.Select(entry => (entry.Id, Log: WorkoutRecents.Read(entry))).Where(item => item.Log is not null)
            .Select(item => (item.Id, Log: item.Log!)).OrderBy(item => item.Log.When).ToList();
        var exercises = new List<(DateOnly Date, DayExercise Item)>();
        foreach (var group in lifts.GroupBy(item => item.Log.Exercise.Trim(), StringComparer.OrdinalIgnoreCase))
        {
            var exercise = ExerciseCatalog.All.FirstOrDefault(item => item.Name.Equals(group.Key, StringComparison.OrdinalIgnoreCase));
            var before = new List<LiftLog>();
            double? heaviest = null;
            foreach (var (id, log) in group)
            {
                var carried = TimedSets.Best(before);
                before.Add(log);
                var max = (log.InSeconds ? carried : LiftProgression.Estimate(before, log.When)) ?? 0;
                exercises.Add((DateOnly.FromDateTime(log.When.LocalDateTime), new(id, log, exercise, SetOutcomes.Grade(log.Sets, max, heaviest, log.InSeconds))));
                if (log.Working.Where(set => set.Reps > 0).Select(set => (double?)set.Kg).Max() is { } top) heaviest = Math.Max(heaviest ?? 0, top);
            }
        }
        return exercises.GroupBy(item => item.Date).OrderByDescending(day => day.Key)
            .Select(day => new WorkoutDay(day.Key, FocusOf(day.Select(item => item.Item)), day.OrderBy(item => item.Item.Log.When).Select(item => item.Item).ToList())).ToList();
    }

    // The name saved with the lifts; older entries take it from the muscles trained.
    static string FocusOf(IEnumerable<DayExercise> items)
    {
        var all = items.ToList();
        return all.Select(item => item.Log.Day).OfType<string>().GroupBy(day => day).OrderByDescending(day => day.Count()).FirstOrDefault()?.Key
            ?? PlanEngine.Focus(new PlanDay(0, DayType.Hypertrophy, all.Where(item => item.Exercise is not null).Select(item => new PlanItem(item.Exercise!.Id, 1, 1, 0, 0)).ToList()));
    }

    /// <summary>The last workout of this kind before <paramref name="date"/>.</summary>
    public static WorkoutDay? Previous(IReadOnlyList<WorkoutDay> days, string focus, DateOnly date) =>
        days.FirstOrDefault(day => day.Date < date && day.Focus == focus);

    /// <summary>How a planned exercise differs from its last session before <paramref name="date"/>, by the heaviest set done then.</summary>
    public static PlanChange Change(PlanItem item, IReadOnlyList<WorkoutDay> days, DateOnly date)
    {
        var last = days.Where(day => day.Date < date).SelectMany(day => day.Exercises).FirstOrDefault(done => done.Exercise?.Id == item.Exercise && done.Top is not null);
        return last is null ? new(true) : new(false, item.Kg > 0 || last.Top!.Kg > 0 ? item.Kg - last.Top!.Kg : 0, ExerciseCatalog.Find(item.Exercise)?.Hold == last.Log.InSeconds ? item.Reps - last.Top!.Reps : 0, item.Sets - last.Log.Working.Count);
    }

    /// <summary>
    /// Which plan day each workout date of this week trained: the day that shares most of its exercises, at least half of them
    /// for earlier dates and at least one for today, so a workout picked out of order is known after reopening the app.
    /// </summary>
    public static Dictionary<DateOnly, int> Trained(PlanWeek week, IEnumerable<LiftLog> logs, DateOnly today)
    {
        var monday = PlanEngine.MondayOf(today);
        var lifted = logs.Select(log => (Date: DateOnly.FromDateTime(log.When.LocalDateTime), Id: ExerciseCatalog.All.FirstOrDefault(item => WorkoutRecents.Matches(log, item.Name))?.Id))
            .Where(item => item.Date >= monday && item.Date <= today && item.Id is not null).GroupBy(item => item.Date).OrderBy(day => day.Key);
        var trained = new Dictionary<DateOnly, int>();
        foreach (var date in lifted)
        {
            var ids = date.Select(item => item.Id!).ToHashSet();
            var best = week.Days.Where(day => day.Type != DayType.Rest && !trained.ContainsValue(day.Day))
                .Select(day => (day.Day, Shared: day.Items.Count(item => ids.Contains(item.Exercise)), day.Items.Count))
                .Where(day => day.Shared > 0 && (date.Key == today || day.Shared * 2 >= day.Count)).OrderByDescending(day => day.Shared).FirstOrDefault();
            if (best.Shared > 0) trained[date.Key] = best.Day;
        }
        return trained;
    }

    /// <summary>
    /// The plan day to show today: the one already started today, else <paramref name="trainingDay"/> (PlanEngine.TrainingDay),
    /// unless that was trained earlier this week out of order; then the first lift day not trained yet.
    /// </summary>
    public static int Suggest(PlanWeek week, IEnumerable<LiftLog> logs, int trainingDay, DateOnly today)
    {
        var trained = Trained(week, logs, today);
        if (trained.TryGetValue(today, out var started)) return started;
        if (!trained.ContainsValue(trainingDay)) return trainingDay;
        return week.Days.Where(day => day.Type != DayType.Rest && !trained.ContainsValue(day.Day)).Select(day => (int?)day.Day).FirstOrDefault() ?? trainingDay;
    }
}
