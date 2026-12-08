namespace FamilyHub.Client.Core;

/// <summary>
/// Session-to-session progression for weighted lifts (double progression with a back-off and a break rule):
/// <list type="bullet">
/// <item>Hitting the goal (every working set at the top weight reaches the target reps with at least 1 rep left) moves the next
/// session up one weight step.</item>
/// <item>Two sessions in a row that miss reps at the same weight drop the weight by about 10 percent.</item>
/// <item>Anything in between repeats the weight.</item>
/// <item>After more than three weeks without the lift, or when the rep range changes (a strength day after a hypertrophy day),
/// the weight comes from the estimated max of the last three sessions, reduced for the time off.</item>
/// </list>
/// Reps in reserve are read at the middle of the button the lifter pressed: "1–2" counts as 1.5 and "3–4" as 3.5.
/// </summary>
public static class LiftProgression
{
    public const int BreakDays = 21, RepRangeTolerance = 3;
    public const double BackOff = 0.9;

    /// <summary>Reps left as a number: the buttons store the low end of "1–2" and "3–4", read here at their middle.</summary>
    public static double Reserve(int rir) => rir switch { 1 => 1.5, 3 => 3.5, < 0 => 0, _ => rir };

    /// <summary>The share of strength kept after a break: all of it for three weeks, then down to 90 percent at nine weeks
    /// and 85 percent from about three months.</summary>
    public static double Retained(double days) =>
        days <= BreakDays ? 1 : Math.Max(0.85, 1 - 0.1 * (days - BreakDays) / 42);

    /// <summary>The estimated max from the newest three sessions (newest counts most: 50, 30 and 20 percent) within nine weeks of
    /// the newest, reduced for the days since the newest session. Null without a working set.</summary>
    public static double? Estimate(IEnumerable<LiftLog> logs, DateTimeOffset now)
    {
        var sessions = Sessions(logs).ToList();
        if (sessions.Count == 0) return null;
        var newest = sessions[0].When;
        var recent = sessions.Where(log => (newest - log.When).TotalDays <= 63).Take(3).Select(SessionMax).ToList();
        double[] shares = [0.5, 0.3, 0.2];
        var total = shares.Take(recent.Count).Sum();
        var blended = recent.Select((max, at) => max * shares[at]).Sum() / total;
        return blended * Retained((now - newest).TotalDays);
    }

    /// <summary>The estimate from one session: its working sets blended in order, as during the workout.</summary>
    public static double SessionMax(LiftLog log)
    {
        double? estimate = null;
        foreach (var set in log.Working.Where(set => set.Reps > 0)) estimate = LiftEngine.Blend(set.ToLiftSet(), estimate);
        return estimate ?? 0;
    }

    /// <summary>
    /// The weight for the next session of an exercise, or null when there is no history (the plan then uses its estimate).
    /// <paramref name="up"/> and <paramref name="down"/> give the next owned weight above, and the nearest owned weight at or
    /// below, a weight.
    /// </summary>
    public static double? NextWeight(IEnumerable<LiftLog> logs, DateTimeOffset now, int targetReps, int targetRir,
        Func<double, double> up, Func<double, double> down, Func<double, int, int, double> fromEstimate)
    {
        var sessions = Sessions(logs).ToList();
        if (sessions.Count == 0) return null;
        var last = sessions[0];
        var typical = (int)Math.Round(last.Working.Where(set => set.Reps > 0).Average(set => set.Reps));
        if ((now - last.When).TotalDays > BreakDays || Math.Abs(typical - targetReps) > RepRangeTolerance)
            return Estimate(sessions, now) is { } max ? fromEstimate(max, targetReps, targetRir) : null;

        var (weight, outcome) = Outcome(last, targetReps);
        // A step up needs the estimate to allow at least target minus 3 reps to failure at the new weight, so one heavy
        // attempt or a light step on dumbbells never outruns the lifter.
        if (outcome == Result.Hit)
            return Estimate(sessions, now) is { } max && up(weight) <= max / (1 + (targetReps - 3) / 30.0) + 1e-9 ? up(weight) : weight;
        if (outcome == Result.Missed && sessions.Count > 1 && (last.When - sessions[1].When).TotalDays <= BreakDays
            && Outcome(sessions[1], targetReps) is var before && before.Kind == Result.Missed && Math.Abs(before.Weight - weight) < 0.01)
            return down(weight * BackOff);
        return weight;
    }

    public enum Result { Hit, Held, Missed }

    /// <summary>How a session went at its working weight: the heaviest weight that reached the target reps in some set
    /// (a heavier set that fell short counts as an attempt), or the heaviest weight when no set reached them.</summary>
    public static (double Weight, Result Kind) Outcome(LiftLog log, int targetReps)
    {
        var working = log.Working.Where(set => set.Reps > 0 || set.Kg > 0).ToList();
        var reached = working.Where(set => set.Reps >= targetReps).ToList();
        var weight = (reached.Count > 0 ? reached : working).Max(set => set.Kg);
        var top = working.Where(set => Math.Abs(set.Kg - weight) < 0.01).ToList();
        if (top.Any(set => set.Reps < targetReps)) return (weight, Result.Missed);
        return (weight, top.All(set => Reserve(set.Rir) >= 1) ? Result.Hit : Result.Held);
    }

    /// <summary>
    /// The week with fresh weights for today and the days after it, from the sessions logged before each day. Days the lifter
    /// marked strong, max checks and bodyweight work keep their plan; a weight the history cannot judge stays as it is.
    /// </summary>
    public static PlanWeek Refresh(PlanWeek week, int fromDay, IReadOnlyList<LiftLog> logs, PlanContext? context, DateTimeOffset now)
    {
        PlanItem Fresh(PlanItem item, PlanDay day)
        {
            if (day.Strong || day.Type is DayType.Max or DayType.Rest || item.Kg <= 0 || ExerciseCatalog.Find(item.Exercise) is not { Bodyweight: false, Hold: false } exercise)
                return item;
            var date = week.Monday.AddDays(day.Day);
            var before = logs.Where(log => WorkoutRecents.Matches(log, exercise.Name) && DateOnly.FromDateTime(log.When.LocalDateTime) < date).ToList();
            var reps = day.Type == DayType.Strength ? (exercise.Compound ? 5 : 8) : (exercise.Compound ? 8 : 12);
            var weights = context?.LadderFor(exercise).Weights ?? [];
            double Up(double kg) => weights.Count == 0 ? kg + 2.5 : weights.Where(w => w > kg + 1e-9).DefaultIfEmpty(kg).Min();
            double Down(double kg) => weights.Count == 0 ? Math.Max(2.5, Math.Floor(kg / 2.5) * 2.5) : weights.Where(w => w <= kg + 1e-9).DefaultIfEmpty(weights[0]).Max();
            double FromEstimate(double max, int target, int rir) => context is null ? new LiftEngine().WeightFor(max, target, rir) : context.LadderFor(exercise).Pick(max, target, rir).Kg;
            var when = new DateTimeOffset(date.ToDateTime(TimeOnly.MinValue));
            return NextWeight(before, when < now ? now : when, reps, PlanEngine.Rir(day.Type, item), Up, Down, FromEstimate) is { } kg && kg > 0
                ? item with { Kg = kg, Reps = reps } : item;
        }
        return week with { Days = week.Days.Select(day => day.Day < fromDay ? day : day with { Items = day.Items.Select(item => Fresh(item, day)).ToList() }).ToList() };
    }

    /// <summary>Logs with at least one working set that moved the weight, newest first.</summary>
    static IEnumerable<LiftLog> Sessions(IEnumerable<LiftLog> logs) =>
        logs.Where(log => log.Working.Any(set => set.Reps > 0)).OrderByDescending(log => log.When);
}
