namespace FamilyHub.Client.Core;

/// <summary>
/// Session-to-session progression for weighted lifts (double progression with a back-off and a break rule):
/// <list type="bullet">
/// <item>Hitting the goal (every working set at the top weight reaches the target reps with at least 1 rep left) moves the next
/// session up one weight step (<see cref="LoadSteps"/>), when the estimate allows at least the target minus 2 reps there. When the
/// next weight is too heavy for that (a 5 kg lateral raise whose next dumbbell is 7.5 kg), the next session adds one rep at the
/// same weight instead, up to the target plus 3, until the estimate allows the step (double progression).</item>
/// <item>Two sessions in a row that miss reps at the same weight drop the weight by about 10 percent.</item>
/// <item>Anything in between repeats the weight.</item>
/// <item>After more than three weeks without the lift, or when the rep range changes (a strength day after a hypertrophy day),
/// the weight comes from the estimated max of the last three sessions, reduced for the time off.</item>
/// <item>A light session ("Under the weather") never lowers a weight or counts as a miss: the plan goes on from the session before
/// it. When every set still beat its numbers, the plan takes the same step up as after any other hit.</item>
/// </list>
/// Reps in reserve are read at the middle of the button the lifter pressed: "1–2" counts as 1.5 and "3–4" as 3.5.
/// </summary>
public static class LiftProgression
{
    /// <summary>A step up needs the estimate to allow the target reps less this many at the heavier weight.</summary>
    public const int StepReserve = 2;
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
        var all = Sessions(logs).ToList();
        if (all.Count == 0) return null;
        var sessions = Usual(all);
        var newest = sessions[0].When;
        var recent = sessions.Where(log => (newest - log.When).TotalDays <= 63).Take(3).Select(SessionMax).ToList();
        double[] shares = [0.5, 0.3, 0.2];
        var total = shares.Take(recent.Count).Sum();
        var blended = recent.Select((max, at) => max * shares[at]).Sum() / total;
        // A light day since then counts as training, and its sets only when they show more than the estimate.
        var light = LightSince(all, sessions).Select(SessionMax).DefaultIfEmpty(0).Max();
        return Math.Max(blended, light) * Retained((now - all[0].When).TotalDays);
    }

    // The sessions the plan goes by: the ones that were not light, or all of them when there is nothing else yet.
    static List<LiftLog> Usual(List<LiftLog> sessions) => sessions.Where(log => !log.Light).ToList() is { Count: > 0 } usual ? usual : sessions;

    // The light sessions newer than the last usual one, newest first.
    static IEnumerable<LiftLog> LightSince(List<LiftLog> all, List<LiftLog> usual) => all.TakeWhile(log => log.When > usual[0].When);

    /// <summary>Whether every working set of a light session went over its numbers: more reps, or more left, than the target with
    /// 2 in reserve. A heavier set than the first one counts when it reached the reps, since the set before earned it.</summary>
    public static bool Beaten(LiftLog log, int targetReps)
    {
        var working = log.Working;
        return working.Count > 0 && working.All(set => set.Reps >= targetReps
            && (set.Reps + Reserve(set.Rir) >= targetReps + 2.5 || set.Kg > working[0].Kg + 0.01));
    }

    /// <summary>
    /// The estimate from one session: its working sets blended in order, as during the workout. A set with "5+" left only shows the
    /// least the lifter can do, so the sets before a heavier one do not hold the estimate down.
    /// </summary>
    public static double SessionMax(LiftLog log)
    {
        double? estimate = null;
        var least = false;
        foreach (var set in log.Working.Where(set => set.Reps > 0))
        {
            var lift = set.ToLiftSet();
            estimate = least ? Math.Max(estimate!.Value, LiftEngine.EstimatedMax(lift)) : LiftEngine.Blend(lift, estimate);
            least = set.Rir >= WorkoutSession.MaxRirChoice;
        }
        return estimate ?? 0;
    }

    /// <summary>The next session's weight and reps for one exercise.</summary>
    public sealed record NextLoad(double Kg, int Reps);

    /// <summary>The most reps the plan adds at one weight while the next weight is too heavy: the target plus 3.</summary>
    public static int TopReps(int targetReps) => targetReps + RepRangeTolerance;

    /// <summary>
    /// The load for the next session of an exercise, or null when there is no history (the plan then uses its estimate).
    /// <paramref name="up"/> and <paramref name="down"/> give the next loadable weight up (<see cref="LoadSteps.Up"/>), and the
    /// nearest loadable weight at or below, a weight.
    /// </summary>
    public static NextLoad? Next(IEnumerable<LiftLog> logs, DateTimeOffset now, int targetReps, int targetRir,
        Func<double, double> up, Func<double, double> down, Func<double, int, int, NextLoad> fromEstimate)
    {
        var all = Sessions(logs).ToList();
        if (all.Count == 0) return null;
        var sessions = Usual(all);
        var load = AfterUsual();
        // Each light session that beat all its numbers adds the step it would add on any other day.
        foreach (var light in LightSince(all, sessions).Reverse())
            if (load is { } planned && Beaten(light, targetReps)) load = Raise(planned.Kg, planned.Reps);
        return load;

        // A step up needs the estimate to allow at least target minus 2 reps to failure at the new weight, so one heavy
        // attempt or a far heavier dumbbell never outruns the lifter. Until then the reps climb at this weight.
        NextLoad Raise(double weight, int reps) => up(weight) is var heavier && Estimate(all, now) is { } max && heavier > weight + 1e-9
            && heavier <= max / (1 + (targetReps - StepReserve) / 30.0) + 1e-9
            ? new(heavier, targetReps) : new(weight, Math.Clamp(reps + 1, targetReps, TopReps(targetReps)));

        NextLoad? AfterUsual()
        {
            var last = sessions[0];
            var typical = (int)Math.Round(last.Working.Where(set => set.Reps > 0).Average(set => set.Reps));
            // After a break, a lighter rep range, or sessions 3 or more reps under the target (5-rep strength sets before an 8-rep
            // day), the load starts again from the estimate.
            // So does a session planned for fewer reps than this one: 40 kg for 6 on a strength day is no weight for 8.
            var planned = last.Working.Select(set => set.Goal?.Reps).FirstOrDefault(goal => goal > 0) ?? targetReps;
            if ((now - all[0].When).TotalDays > BreakDays || planned < targetReps && typical < targetReps || typical - targetReps > RepRangeTolerance || targetReps - typical >= 3)
                return Estimate(all, now) is { } fresh ? fromEstimate(fresh, targetReps, targetRir) : null;

            var (weight, outcome) = Outcome(last, targetReps);
            // The weakest set at the working weight sets the reps: extra reps come only once every set has them.
            var fewest = last.Working.Where(set => set.Reps > 0 && Math.Abs(set.Kg - weight) < 0.01).Select(set => set.Reps).DefaultIfEmpty(targetReps).Min();
            if (outcome == Result.Hit) return Raise(weight, fewest);
            if (outcome == Result.Missed && sessions.Count > 1 && (last.When - sessions[1].When).TotalDays <= BreakDays
                && Outcome(sessions[1], targetReps) is var before && before.Kind == Result.Missed && Math.Abs(before.Weight - weight) < 0.01)
                return new(down(weight * BackOff), targetReps);
            // A set at its limit or a single miss repeats the weight at the normal reps.
            return new(weight, targetReps);
        }
    }

    public enum Result { Hit, Held, Missed }

    /// <summary>How a session went at its working weight: the heaviest weight that reached the target reps in some set
    /// (a heavier set that fell short counts as an attempt), or, when no set reached them, the weight most sets used (the
    /// heavier on a tie), so one heavier try never sets the next session.</summary>
    public static (double Weight, Result Kind) Outcome(LiftLog log, int targetReps)
    {
        var working = log.Working.Where(set => set.Reps > 0 || set.Kg > 0).ToList();
        var reached = working.Where(set => set.Reps >= targetReps).ToList();
        var weight = reached.Count > 0 ? reached.Max(set => set.Kg)
            : working.GroupBy(set => set.Kg).OrderByDescending(group => group.Count()).ThenByDescending(group => group.Key).First().Key;
        var top = working.Where(set => Math.Abs(set.Kg - weight) < 0.01).ToList();
        if (top.Any(set => set.Reps < targetReps)) return (weight, Result.Missed);
        return (weight, top.All(set => Reserve(set.Rir) >= 1) ? Result.Hit : Result.Held);
    }

    /// <summary>
    /// The week with fresh weights for today and the days after it, from the sessions logged before each day. Days the lifter
    /// marked strong and max checks keep their plan, and bodyweight work takes its reps from the last session. With
    /// <paramref name="maxes"/> (<see cref="LiftEstimates.Maxes(IReadOnlyList{LiftLog}, Athlete, IReadOnlyDictionary{string, int}?, DateTimeOffset)"/>) a lift
    /// that is new, or was not done for weeks, follows what similar lifts showed.
    /// </summary>
    public static PlanWeek Refresh(PlanWeek week, int fromDay, IReadOnlyList<LiftLog> logs, PlanContext? context, DateTimeOffset now, IReadOnlyDictionary<string, double>? maxes = null)
    {
        PlanItem Fresh(PlanItem item, PlanDay day)
        {
            if (day.Strong || item.MaxCheck || day.Type is DayType.Max or DayType.Rest || ExerciseCatalog.Find(item.Exercise) is not { } exercise || exercise.Weighted && item.Kg <= 0)
                return item;
            var date = week.Monday.AddDays(day.Day);
            var before = logs.Where(log => WorkoutRecents.Matches(log, exercise.Name) && DateOnly.FromDateTime(log.When.LocalDateTime) < date).ToList();
            // With weight added the reps start over: the last session's count was for the body alone.
            if (exercise is { Bodyweight: true, Hold: false } && BodyweightReps.AddedKg(before, now, exercise) is > 0 and var added)
                return item with { Kg = added, Reps = BodyweightReps.Start(day.Type, exercise) };
            if (exercise is { Bodyweight: true, Hold: false }) item = item with { Kg = 0 };
            if (!exercise.Weighted)
                return context is not null && (exercise.Hold ? TimedSets.NextSeconds(before, exercise) : BodyweightReps.Next(before, now, day.Type, exercise)) is { } count ? item with { Reps = count } : item;
            var weights = context?.LadderFor(exercise).Weights;
            var share = LoadSteps.Share(exercise);
            var when = new DateTimeOffset(date.ToDateTime(TimeOnly.MinValue));
            if (exercise.Hold)
                return TimedSets.NextKg(before, when < now ? now : when, item.Reps, kg => LoadSteps.Up(kg, weights, share), kg => LoadSteps.Down(kg, weights)) is { } carried ? item with { Kg = carried } : item;
            var reps = PlanEngine.BaseReps(day.Type, exercise);
            // From the estimate the ladder sets the reps too: 6 kg dumbbells for a 7 kg max are 4 reps, not the target 8.
            var stale = before.Count > 0 && (now - before.Max(log => log.When)).TotalDays > BreakDays;
            NextLoad FromEstimate(double own, int target, int rir) => stale && maxes is not null && maxes.TryGetValue(exercise.Id, out var known) ? Load(Math.Max(own, known), target, rir) : Load(own, target, rir);
            // The last session may have been at another gym, with weights this one does not have.
            double Loadable(double kg) => weights is { Count: > 0 } && !weights.Any(weight => Math.Abs(weight - kg) < 0.01) ? LoadSteps.Down(kg, weights) : kg;
            NextLoad Load(double max, int target, int rir) =>
                context?.LadderFor(exercise).Pick(max, target, rir) is { } pick ? new(pick.Kg, pick.Reps) : new(new LiftEngine().WeightFor(max, target, rir), target);
            return (Next(before, when < now ? now : when, reps, PlanEngine.Rir(day.Type, item), kg => LoadSteps.Up(kg, weights, share), kg => LoadSteps.Down(kg, weights), FromEstimate)
                ?? (before.Count == 0 && maxes is not null && maxes.TryGetValue(exercise.Id, out var similar) ? FromEstimate(similar, reps, PlanEngine.Rir(day.Type, item)) : null))
                is { Kg: > 0 } load ? item with { Kg = Loadable(load.Kg), Reps = load.Reps } : item;
        }
        return week with { Days = week.Days.Select(day => day.Day < fromDay ? day : day with { Items = day.Items.Select(item => Fresh(item, day)).ToList() }).ToList() };
    }

    /// <summary>Logs with at least one working set that moved the weight, newest first. Sets in seconds say nothing about a one-rep max.</summary>
    static IEnumerable<LiftLog> Sessions(IEnumerable<LiftLog> logs) =>
        logs.Where(log => !log.InSeconds && log.Working.Any(set => set.Reps > 0)).OrderByDescending(log => log.When);
}
