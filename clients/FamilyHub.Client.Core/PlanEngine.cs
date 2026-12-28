namespace FamilyHub.Client.Core;

public enum DayType { Hypertrophy, Strength, Max, Rest }

/// <summary>One exercise in a day: sets x reps at a weight (0 means the lifter finds a first weight), with rest between sets. InsteadOf is the exercise it was swapped in for.</summary>
public sealed record PlanItem(string Exercise, int Sets, int Reps, double Kg, int RestSeconds, int? RestBeforeStrong = null, string? InsteadOf = null)
{
    /// <summary>One heavy single that tests the lift; the rest of the day is a normal workout.</summary>
    public bool MaxCheck => Sets == 1 && Reps == 1 && Kg > 0;
}

/// <summary>
/// One day of the week (0 Monday to 6 Sunday). Strong marks a day the lifter made harder ("Feeling strong"): its items carry the
/// change. Light marks an easier one ("Under the weather"): its items stay the normal plan and <see cref="PlanEdits.Shown"/>
/// gives the day to train, so turning it off brings back exactly what was there.
/// </summary>
public sealed record PlanDay(int Day, DayType Type, IReadOnlyList<PlanItem> Items, bool Strong = false, bool Light = false)
{
    public string TypeName => Type.ToString().ToLowerInvariant();
}

public sealed record PlanWeek(DateOnly Monday, IReadOnlyList<PlanDay> Days);

/// <summary>
/// What the lifter has: the equipment they own, the weights each can load (by exercise id or equipment id) and their answers
/// to the strength check, their age and the exercises they have logged. Without a context every exercise is allowed and weights round to the engine's increment.
/// </summary>
public sealed record PlanContext(IReadOnlyCollection<string> Owned, IReadOnlyDictionary<string, WeightLadder>? Ladders = null,
    IReadOnlyDictionary<string, int>? Strength = null, KitInventory? Kit = null, IReadOnlyCollection<string>? Favourites = null, IReadOnlyDictionary<string, int>? Earned = null,
    int? Age = null, IReadOnlyCollection<string>? Lifted = null)
{
    /// <summary>The lifter's level on a progression: the setup answer, or the level earned in logged workouts when higher.</summary>
    public int Level(string chain) => Math.Max(StrengthCheck.Level(chain, Strength), Earned?.GetValueOrDefault(chain) ?? 0);

    /// <summary>The lifter starred this exercise, so the plan and swaps prefer it.</summary>
    public bool Favourite(Exercise exercise) => Favourites?.Contains(exercise.Id) == true;

    /// <summary>Owned equipment allows the exercise, and counted dumbbells include a pair where it needs one.</summary>
    public bool Allows(Exercise exercise) => exercise.Possible(Owned) && (Kit is null || Kit.Allows(exercise));

    /// <summary>The equipment allows it and it suits the lifter's age and strength.</summary>
    public bool Offers(Exercise exercise) => Allows(exercise) && ExerciseFit.Suits(exercise, this);

    public WeightLadder LadderFor(Exercise exercise)
    {
        if (Kit?.LadderFor(exercise) is { } exact) return exact;
        if (Ladders is not null && Ladders.TryGetValue(exercise.Id, out var own) && own.Usable) return own;
        var kind = exercise.Required.FirstOrDefault(id => EquipmentCatalog.Find(id)?.Weighted == true) ?? "machine";
        return Ladders is not null && Ladders.TryGetValue(kind, out var shared) && shared.Usable ? shared : EquipmentCatalog.DefaultLadder(kind);
    }
}

/// <summary>
/// Builds a training week from the lift days, the exercises the lifter can do and the goal. The split follows the number of
/// days (full body up to three, upper and lower, push pull legs). Day types rotate with the week number: hypertrophy by default,
/// strength days mixed in, and a max-strength check on the first lift day every fourth week. Exercises stay for a block
/// of four weeks and then rotate (<see cref="PlanPicks"/>). Weights come from the estimated max per exercise through <see cref="LiftEngine"/>.
/// </summary>
public static class PlanEngine
{
    private static readonly string[][] Full = [["chest", "back", "legs", "shoulders", "core"]];
    private static readonly string[][] Upper = [["chest", "back", "shoulders", "arms"], ["legs", "core"]];
    private static readonly string[][] Push = [["chest", "shoulders", "arms"], ["back", "arms", "core"], ["legs", "core"]];

    // Two or three workouts a week train the whole body each time, so a muscle works two or three times a week and not once (owner,
    // 23 Dec 2026). Each day leads with another big lift. Shoulders, arms, calves and core share the time that is left;
    // the calves are on the second day, because the first one is the max check every fourth week.
    private static readonly string[][] FullTwice = [["legs", "chest", "back", "shoulders", "arms", "core"], ["chest", "back", "legs", "shoulders", "core"]];
    private static readonly string[][] FullThrice = [["legs", "chest", "back", "shoulders", "arms", "core"], ["chest", "back", "legs", "core"], ["back", "legs", "chest", "shoulders", "arms"]];

    internal static bool OnlyDay(string[] day) => ReferenceEquals(day, Full[0]);

    /// <summary>What each lift day of a week trains. Two or three full-body days need a day of rest between them, also from Sunday to Monday; without it the week splits the body.</summary>
    public static IReadOnlyList<string[]> Split(IReadOnlyList<int> days) =>
        days.Count is 2 or 3 && !days.Any(day => days.Contains((day + 1) % 7)) ? days.Count == 2 ? FullTwice : FullThrice : Split(days.Count);

    static IReadOnlyList<string[]> Split(int days) => days switch
    {
        1 => Full,
        2 => Upper,
        3 => Push,
        4 => [Upper[0], Upper[1], Upper[0], Upper[1]],
        _ => Enumerable.Range(0, days).Select(index => (index % 5) switch
        {
            0 => Push[0], 1 => Push[1], 2 => Push[2], 3 => Upper[0], _ => Upper[1]
        }).ToList()
    };

    public static int WeekNumber(DateOnly monday) => (monday.DayNumber - new DateOnly(2026, 1, 5).DayNumber) / 7;

    public static DateOnly MondayOf(DateOnly date) => date.AddDays(-(((int)date.DayOfWeek + 6) % 7));

    /// <summary>
    /// The plan day to train today (0 is Monday). A lift day is itself. On a rest day, when fewer workouts were done this week
    /// before today than were planned before today, the next workout in order is made up today, one a day (owner, 12 Dec 2026:
    /// after days without training the app said "Rest day"). Today's own sessions are not counted, so the choice holds all day.
    /// Planned days before <paramref name="firstDay"/> do not count.
    /// </summary>
    public static int TrainingDay(IEnumerable<int> liftDays, int today, int sessionsBeforeToday, int firstDay = 0)
    {
        var ordered = liftDays.Distinct().Order().ToList();
        if (ordered.Contains(today)) return today;
        var due = ordered.Where(day => day >= firstDay && day < today).ToList();
        return sessionsBeforeToday < due.Count ? due[Math.Max(0, sessionsBeforeToday)] : today;
    }

    /// <summary>
    /// <see cref="TrainingDay"/> from the logged lifts. Planned days before the lifter started were never missed: the start is
    /// the first day of the goal, or the first logged lift when that is earlier (a goal can be set again later).
    /// </summary>
    public static int TrainingDay(IEnumerable<int> liftDays, IEnumerable<DateTimeOffset> lifts, DateOnly? goalStart, DateOnly today)
    {
        var logged = lifts.ToList();
        var monday = MondayOf(today);
        var start = logged.Select(when => (DateOnly?)DateOnly.FromDateTime(when.LocalDateTime)).Append(goalStart).Min() ?? monday;
        return TrainingDay(liftDays, today.DayNumber - monday.DayNumber, SessionsBefore(logged, today), Math.Max(0, start.DayNumber - monday.DayNumber));
    }

    /// <summary>Distinct days this week, before today, with at least one logged lift.</summary>
    public static int SessionsBefore(IEnumerable<DateTimeOffset> lifts, DateOnly today) =>
        lifts.Select(when => DateOnly.FromDateTime(when.LocalDateTime)).Where(day => day >= MondayOf(today) && day < today).Distinct().Count();

    /// <summary>The day's type.</summary>
    public static DayType TypeFor(string goal, int week, int liftDayIndex)
    {
        // Cutting keeps half the days heavy: that is what tells the body to hold on to muscle while eating less.
        if (goal == "cut") return (week + liftDayIndex) % 2 == 0 ? DayType.Strength : DayType.Hypertrophy;
        var strengthShare = goal == "strength" ? 2 : 1;
        return (week + liftDayIndex) % 3 < strengthShare ? DayType.Strength : DayType.Hypertrophy;
    }

    public static PlanWeek Build(DateOnly monday, IReadOnlyList<int> liftDays, IReadOnlyDictionary<string, IReadOnlyList<string>> available,
                                 string goal, IReadOnlyDictionary<string, double> estimatedMax, LiftEngine? engine = null, PlanContext? context = null, bool maxChecks = true)
    {
        engine ??= new LiftEngine();
        var week = WeekNumber(monday);
        var days = liftDays.Distinct().OrderBy(day => day).ToList();
        var split = Split(days);
        var plan = new List<PlanDay>();
        var used = new HashSet<string>();
        var beginner = context is not null && context.Level("push") < 2;
        for (var day = 0; day < 7; day++)
        {
            var index = days.IndexOf(day);
            if (index < 0) { plan.Add(new(day, DayType.Rest, [])); continue; }
            var type = TypeFor(goal, week, index);
            var items = new List<PlanItem>();
            bool Suited(Exercise exercise) => Fits(exercise, DayType.Hypertrophy, estimatedMax, context) && Heavy(exercise, estimatedMax, context);
            var hinge = available.TryGetValue("back", out var backs) && Pool(backs, context).Any(exercise => exercise is { Category: "hinge", Weighted: true } && Suited(exercise));
            foreach (var group in split[index])
            {
                if (!available.TryGetValue(group, out var names) || names.Count == 0) continue;
                var pool = Pool(names, context);
                if (group == "back") pool = PlanPicks.WithRows(pool, context);
                if (pool.Count == 0) continue;
                // A weight whose lightest load is too heavy for the day's reps (an empty 20 kg bar for a 17 kg row) gives way to one that
                // fits. Every day type asks about the longer sets, so a block's lifts stay the same on light and heavy days.
                var picks = PlanPicks.For(group, split[index], index, week, goal, pool, Suited, used, context, hinge);
                items.AddRange(picks.Select(exercise => PlanPicks.ForGoal(ItemFor(exercise, type, estimatedMax, engine, context), exercise, type, goal)));
            }
            // Without equipment a push day held one push-up exercise, four minutes in all: the rest of the body fills a day that short,
            // first the groups the days before and after leave alone.
            int Near(string group) => (plan.Count > 0 && plan[^1].Items.Any(item => ExerciseCatalog.Find(item.Exercise)?.Group == group) ? 1 : 0)
                + (days.Contains(day + 1) && split[index + 1].Contains(group) ? 1 : 0);
            foreach (var group in Fill.Where(group => !split[index].Contains(group)).OrderBy(Near))
            {
                if (items.Count >= FewestItems || !available.TryGetValue(group, out var names)) continue;
                var pool = Pool(names, context);
                if (group == "back") pool = PlanPicks.WithRows(pool, context);
                if (pool.Count == 0) continue;
                var pick = PlanPicks.For(group, split[index], index, week, goal, pool, Suited, [.. used], context, hinge)
                    .FirstOrDefault(exercise => items.All(item => item.Exercise != exercise.Id));
                if (pick is null) continue;
                used.Add(pick.Id);
                items.Add(PlanPicks.ForGoal(ItemFor(pick, type, estimatedMax, engine, context), pick, type, goal));
            }
            plan.Add(items.Count == 0 ? new(day, DayType.Rest, []) : Shortened(new(day, type, items)));
        }
        // A beginner builds up with normal sets first.
        return new(monday, week % PlanPicks.BlockWeeks == PlanPicks.BlockWeeks - 1 && maxChecks && !beginner ? WithMaxCheck(plan, estimatedMax, engine, context) : plan);
    }

    /// <summary>
    /// The last week of a block tests one big lift the lifter has logged, a chest press where there is one. It comes first, while they
    /// are fresh, and the rest of that workout and of the week stays normal (owner, 28 Dec 2026).
    /// </summary>
    static List<PlanDay> WithMaxCheck(List<PlanDay> plan, IReadOnlyDictionary<string, double> estimatedMax, LiftEngine engine, PlanContext? context)
    {
        var tested = plan.SelectMany(day => day.Items.Select(item => (day.Day, Lift: ExerciseCatalog.Find(item.Exercise)!)))
            .Where(found => found.Lift.Tested && estimatedMax.ContainsKey(found.Lift.Id) && context?.Lifted?.Contains(found.Lift.Id) != false)
            .OrderByDescending(found => found.Lift.Group == "chest").FirstOrDefault();
        return tested.Lift is not { } lift ? plan : plan.Select(day => day.Day != tested.Day ? day
            : day with { Items = [ItemFor(lift, DayType.Max, estimatedMax, engine, context), .. day.Items.Where(item => item.Exercise != lift.Id)] }).ToList();
    }

    /// <summary>A lift day has at least this many exercises when the lifter's equipment gives them.</summary>
    public const int FewestItems = 4;
    // The order other muscle groups fill a short day in.
    static readonly string[] Fill = ["legs", "back", "chest", "core", "shoulders", "arms"];

    /// <summary>The longest a planned day should take, before warm-ups.</summary>
    public const int LongestMinutes = 75;

    // Six big lifts at five heavy sets take over an hour and a half: the later ones give up sets first, down to three.
    static PlanDay Shortened(PlanDay day)
    {
        while (Minutes(day) > LongestMinutes && day.Items.Max(item => item.Sets) > 3) day = PlanEdits.Sets(day, -1);
        return day;
    }

    /// <summary>The exercises the lifter picked that their equipment allows and that suit them. A progression (push-ups, pull-ups, squats) collapses to the variant matching their level.</summary>
    private static List<Exercise> Pool(IReadOnlyList<string> names, PlanContext? context)
    {
        var found = names.Select(ExerciseCatalog.Find).Where(exercise => exercise is not null).Select(exercise => exercise!).Where(exercise => context?.Allows(exercise) ?? true).ToList();
        if (context is not null)
            found = found.Select(exercise => exercise.Chain is { } chain ? ExerciseFit.Variant(chain, context) ?? exercise : exercise).Where(exercise => ExerciseFit.Suits(exercise, context))
                .DistinctBy(exercise => exercise.Id).ToList();
        return found.OrderByDescending(exercise => exercise.Compound).ToList();
    }

    /// <summary>The reps a lift day aims for: 5 for big lifts and 8 for small ones on strength days, 8 and 12 otherwise.</summary>
    public static int BaseReps(DayType type, Exercise exercise) => type == DayType.Strength ? (exercise.Compound ? 5 : 8) : (exercise.Compound ? 8 : 12);

    /// <summary>
    /// Whether the lightest load the lifter has allows the fewest reps the plan may ask (<see cref="WeightLadder.FewestReps"/>), with 2 in reserve. Bodyweight
    /// work, holds and lifts without an estimate always fit.
    /// </summary>
    public static bool Fits(Exercise exercise, DayType type, IReadOnlyDictionary<string, double> estimatedMax, PlanContext? context)
    {
        if (context is null || exercise.Bodyweight || exercise.Hold || !estimatedMax.TryGetValue(exercise.Id, out var max)) return true;
        var weights = context.LadderFor(exercise).Weights;
        return weights.Count == 0 || weights[0] <= max / (1 + (WeightLadder.FewestReps(BaseReps(type, exercise)) + 2) / 30.0) + 1e-9;
    }

    /// <summary>Whether the heaviest load the lifter has still tires them within <see cref="WeightLadder.MostReps"/>: 10 kg dumbbells do not for a strong lifter's hip thrust.</summary>
    static bool Heavy(Exercise exercise, IReadOnlyDictionary<string, double> estimatedMax, PlanContext? context) =>
        context is null || exercise.Bodyweight || exercise.Hold || !estimatedMax.TryGetValue(exercise.Id, out var max)
        || context.LadderFor(exercise).Weights is not { Count: > 0 } weights || weights[^1] >= max / (1 + (WeightLadder.MostReps + 2) / 30.0) - 1e-9;

    private static PlanItem ItemFor(Exercise exercise, DayType type, IReadOnlyDictionary<string, double> estimatedMax, LiftEngine engine, PlanContext? context)
    {
        var rest = Rest(exercise, type);
        if (exercise.Hold && (context is not null || exercise.Loaded))
        {
            var kg = !exercise.Loaded || !estimatedMax.TryGetValue(exercise.Id, out var carried) ? 0 : LoadSteps.Nearest(carried, context?.LadderFor(exercise).Weights);
            return new(exercise.Id, type == DayType.Max ? 1 : 3, TimedSets.Seconds(exercise, context), kg, rest);
        }
        var addedKg = exercise.Bodyweight && type != DayType.Max ? estimatedMax.GetValueOrDefault(exercise.Id) : 0;
        if (context is not null && exercise.Bodyweight)
            return type switch
            {
                // Reps of 0 mean "as many as you can": the max-strength check for bodyweight work.
                DayType.Max => new(exercise.Id, 1, 0, 0, rest),
                DayType.Strength => new(exercise.Id, 4, BodyweightReps.Start(type, exercise), addedKg, rest),
                _ => new(exercise.Id, 3, BodyweightReps.Start(type, exercise), addedKg, rest)
            };
        var (sets, reps, rir) = type switch
        {
            DayType.Strength => (exercise.Compound ? 5 : 3, exercise.Compound ? 5 : 8, 2),
            DayType.Max => (1, 1, 0),
            _ => (exercise.Compound ? 4 : 3, exercise.Compound ? 8 : 12, 2)
        };
        if (exercise.Bodyweight || !estimatedMax.TryGetValue(exercise.Id, out var max)) return new(exercise.Id, sets, reps, addedKg, rest);
        // With equipment the weight is one the lifter can load; when the steps are far apart the reps shift to keep the effort right.
        if (context is not null) { var pick = context.LadderFor(exercise).Pick(max, reps, rir); return new(exercise.Id, sets, type == DayType.Max ? 1 : pick.Reps, pick.Kg, rest); }
        return new(exercise.Id, sets, reps, engine.WeightFor(max, reps, rir), rest);
    }

    /// <summary>
    /// Seconds of rest between sets. Heavy compound lifts keep the long rests; easier work rests less (owner, 21 Dec 2026: "the rest
    /// times are a bit long for some easier exercises"), and work meant to keep the heart rate up rests least.
    /// </summary>
    public static int Rest(Exercise exercise, DayType type) =>
        exercise.Conditioning ? (type == DayType.Max ? 90 : 30)
        : exercise.Hold ? 45
        : exercise.Bodyweight ? type switch { DayType.Max => 180, DayType.Strength => 75, _ => 45 }
        : type switch
        {
            DayType.Max => 300,
            DayType.Strength => exercise.Compound ? 180 : 75,
            _ => exercise.Compound ? 120 : 60
        };

    /// <summary>Total minutes: working sets at about 45 seconds each plus the rest between them.</summary>
    /// <summary>The most exercises a day takes: a max check stays short, strength days allow a few accessories, hypertrophy days the most.</summary>
    public static int MaxItems(DayType type) => type switch { DayType.Max => 4, DayType.Strength => 6, _ => 8 };

    /// <summary>
    /// One more exercise for a lift day, or null when the day is full or nothing fits. It comes from the groups the day already
    /// trains, the group with the fewest exercises first, a region the day misses first, accessory work before another big lift,
    /// and never repeats one.
    /// </summary>
    public static PlanItem? Extra(PlanDay day, IReadOnlyDictionary<string, IReadOnlyList<string>> available,
                                  IReadOnlyDictionary<string, double> estimatedMax, PlanContext? context = null, LiftEngine? engine = null)
    {
        if (day.Type == DayType.Rest || day.Items.Count >= MaxItems(day.Type)) return null;
        var inDay = day.Items.Select(item => ExerciseCatalog.Find(item.Exercise)).OfType<Exercise>().ToList();
        var groups = inDay.GroupBy(exercise => exercise.Group).OrderBy(group => group.Count()).Select(group => group.Key);
        foreach (var group in groups)
        {
            if (!available.TryGetValue(group, out var names)) continue;
            var pool = Pool(names, context).Where(exercise => inDay.All(taken => taken.Id != exercise.Id)).ToList();
            if (day.Type == DayType.Max) pool = pool.Where(exercise => exercise.HasMax).ToList();
            // A region the day does not work yet comes first.
            var regions = inDay.Select(ExerciseRegions.Of).ToHashSet();
            var pick = pool.OrderBy(exercise => regions.Contains(ExerciseRegions.Of(exercise))).ThenBy(exercise => context?.Favourite(exercise) == true ? 0 : 1)
                .ThenBy(exercise => exercise.Compound).FirstOrDefault();
            if (pick is not null) return ItemFor(pick, day.Type, estimatedMax, engine ?? new LiftEngine(), context);
        }
        return null;
    }

    /// <summary>
    /// What can replace one exercise of a day: any exercise of the same group the equipment allows and the day does not have.
    /// The same region comes first, starred exercises first within it, then the ones the lifter picked in setup, then the
    /// group's other regions; compound lifts only on a max day. Weight machines count only when the lifter ticked them, since
    /// gyms differ. At most <paramref name="limit"/>.
    /// </summary>
    public static IReadOnlyList<Exercise> Alternatives(PlanDay day, int index, IReadOnlyDictionary<string, IReadOnlyList<string>> available,
                                                      PlanContext? context = null, int limit = int.MaxValue)
    {
        if (index < 0 || index >= day.Items.Count || ExerciseCatalog.Find(day.Items[index].Exercise) is not { } current) return [];
        var picked = available.TryGetValue(current.Group, out var names) ? names.ToHashSet() : [];
        var region = ExerciseRegions.Of(current);
        var group = ExerciseCatalog.All.Where(exercise => exercise.Group == current.Group
            && (!exercise.Required.Contains("machine") || picked.Contains(exercise.Id))).Select(exercise => exercise.Id).ToList();
        return Pool(group, context)
            .Where(exercise => day.Items.All(item => item.Exercise != exercise.Id) && (day.Type != DayType.Max || exercise.HasMax))
            .OrderBy(exercise => ExerciseRegions.Of(exercise) == region ? 0 : 1).ThenBy(exercise => context?.Favourite(exercise) == true ? 0 : 1)
            .ThenBy(exercise => picked.Contains(exercise.Id) ? 0 : 1)
            .ThenBy(exercise => exercise.Compound == current.Compound ? 0 : 1)
            .Take(limit).ToList();
    }

    /// <summary>The reps left in the tank the plan aims for: none on a max check or an as-many-as-you-can set, two otherwise.</summary>
    public static int Rir(DayType type, PlanItem item) => type == DayType.Max || item.MaxCheck || item.Reps == 0 ? 0 : 2;

    /// <summary>What a lift day trains, from the groups of its exercises: push, pull, legs, upper body, full body or core.</summary>
    public static string Focus(PlanDay day)
    {
        var groups = day.Items.Select(item => ExerciseCatalog.Find(item.Exercise)?.Group).OfType<string>().ToHashSet();
        bool push = groups.Contains("chest") || groups.Contains("shoulders"), pull = groups.Contains("back"), legs = groups.Contains("legs");
        return (push, pull, legs) switch
        {
            (false, false, true) => "legs",
            (true, false, false) => "push",
            (false, true, false) => "pull",
            (true, true, false) => "upper",
            (false, false, false) => groups.Contains("arms") ? "arms" : "core",
            _ => "full"
        };
    }

    /// <summary>The break between two exercises, for moving to the next station and setting up.</summary>
    public const int TransitionSeconds = 120;

    public static int Minutes(PlanDay day) => (int)Math.Round((day.Items.Sum(item => item.Sets * 45 + (item.Sets - 1) * item.RestSeconds)
        + Math.Max(0, day.Items.Count - 1) * TransitionSeconds) / 60.0);

    /// <summary>The sets, reps, weight and rest for one exercise on a day of this type.</summary>
    public static PlanItem Item(Exercise exercise, DayType type, IReadOnlyDictionary<string, double> estimatedMax, PlanContext? context = null) =>
        ItemFor(exercise, type, estimatedMax, new LiftEngine(), context);
}
