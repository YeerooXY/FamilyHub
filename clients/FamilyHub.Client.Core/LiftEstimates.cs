namespace FamilyHub.Client.Core;

/// <summary>
/// Starting weights and energy for lifting before (and alongside) logged sessions. A starting max comes from body weight, sex
/// and the strength-check answers; a logged lift always replaces it. Energy comes from body weight, the time under load and
/// the rest, plus the mechanical work of the weight moved. Both are estimates and get better as the lifter logs.
/// </summary>
public static class LiftEstimates
{
    // Share of the intermediate level reached at each strength level (0 = beginner, 5 = elite).
    static readonly double[] LevelScale = [0.45, 0.6, 0.75, 1.0, 1.2, 1.4];

    /// <summary>The estimated one-rep max for an exercise, or the starting weight of a carry. Null for work without a weight.</summary>
    public static double? StartingMax(Exercise exercise, double bodyKg, string sex, IReadOnlyDictionary<string, int>? strength)
    {
        if (!exercise.Weighted || bodyKg <= 0) return null;
        var chain = exercise.Group switch
        {
            "legs" => "squat", "back" => "pull", "core" => "plank",
            "arms" => exercise.Category is "biceps" or "forearms" ? "pull" : "push", _ => "push"
        };
        var level = Math.Clamp(StrengthCheck.Level(chain, strength), 0, LevelScale.Length - 1);
        if (exercise.Loaded) return TimedSets.StartingKg(bodyKg, sex, LevelScale[level]);
        // An intermediate lifter's max as a share of body weight, by the kind of movement.
        var ratio = (exercise.Group, exercise.Category) switch
        {
            // Movements far from the main lift of their kind (22 Dec 2026: good mornings started at the deadlift's weight).
            _ when exercise.Id == "good-morning" => 0.45,
            _ when exercise.Id is "romanian-deadlift" or "dumbbell-rdl" => 0.75,
            _ when exercise.Id == "leg-press" => 1.5,
            _ when exercise.Id == "front-squat" => 0.8,
            _ when exercise.Id == "cable-pull-through" => 0.6,
            ("legs", "quads") => 1.0, ("legs", "glutes") => 1.0, ("legs", "hamstrings") => 0.5, ("legs", "calves") => 0.8,
            ("back", "hinge") => 1.2, ("back", "traps") => 1.0, ("back", _) => 0.6,
            ("chest", "press") => 0.75, ("chest", "fly") => 0.25, ("chest", _) => 0.5,
            ("shoulders", "press") => 0.45, ("shoulders", _) => 0.12,
            // A close-grip press is a bench press with the hands in: about 87 percent of the bench, not a curl's 0.3.
            ("arms", "triceps") when exercise.Compound => 0.65, ("arms", "forearms") => 0.2, ("arms", _) => 0.3,
            _ => 0.3
        };
        if (!exercise.Compound && exercise.Group is "legs" or "chest" or "back") ratio *= 0.6;
        // A lunge also carries the body on one leg, so each hand holds far less than in a squat.
        if (exercise.Icon == "lift-lunge") ratio *= 0.6;
        // Dumbbells and kettlebells are loaded per hand.
        if (exercise.Required.Any(need => need is "dumbbell" or "kettlebell")) ratio *= 0.4;
        return Math.Round(bodyKg * ratio * LevelScale[level] * StrengthScaling.Factor(exercise.Id, sex), 1);
    }

    const double StrengthBmi = 27;

    /// <summary>Logged maxes, with a starting estimate for every exercise that has none yet.</summary>
    public static Dictionary<string, double> Maxes(IEnumerable<FitnessEntry> entries, FitnessState state) =>
        Maxes(entries.Select(WorkoutRecents.Read).OfType<LiftLog>().ToList(), state.AthleteOn(DateOnly.FromDateTime(DateTime.Now)), state.Choices?.Strength, DateTimeOffset.UtcNow);

    /// <summary>Maxes from the logs up to <paramref name="now"/>, with starting estimates from the athlete's body weight and sex for the rest.</summary>
    public static Dictionary<string, double> Maxes(IReadOnlyList<LiftLog> logs, Athlete athlete, IReadOnlyDictionary<string, int>? strength, DateTimeOffset now)
    {
        var maxes = WorkoutRecents.Maxes(logs.Where(log => log.When <= now), now);
        // A carry has no one-rep max: its entry is the weight carried last.
        foreach (var carry in ExerciseCatalog.All.Where(exercise => exercise.Loaded))
            if (TimedSets.LastKg(logs.Where(log => WorkoutRecents.Matches(log, carry.Name)), now) is { } last) maxes[carry.Id] = last;
        // Neither has a bodyweight exercise: its entry is the weight to add, for the lifters who add one.
        foreach (var plain in ExerciseCatalog.All.Where(exercise => exercise is { Bodyweight: true, Hold: false }))
        {
            maxes.Remove(plain.Id);
            if (BodyweightReps.AddedKg(logs.Where(log => log.When <= now && WorkoutRecents.Matches(log, plain.Name)), now, plain) is > 0 and var added) maxes[plain.Id] = added;
        }
        if (athlete.Sex is not { } sex || athlete.Kg is not { } kg) return maxes;
        // Strength follows muscle, not fat: above a BMI of 27 the extra weight adds nothing to a first load.
        if (athlete.Person is { HeightCm: > 0 } person) kg = Math.Min(kg, StrengthBmi * Math.Pow(person.HeightCm / 100, 2));
        // A logged lift also corrects the estimates of similar ones that were not logged, or not lately.
        LiftCarry.Apply(maxes, logs, exercise => StartingMax(exercise, kg, sex, strength), now);
        foreach (var exercise in ExerciseCatalog.All)
            if (!maxes.ContainsKey(exercise.Id) && StartingMax(exercise, kg, sex, strength) is { } max)
                maxes[exercise.Id] = max;
        return maxes;
    }

    /// <summary>
    /// How hard a weight is for the lifter, by its share of the estimated one-rep max: under 60 percent is a warm-up, under
    /// 78 moderate (most hypertrophy work), under 88 hard (strength sets) and from 88 heavy (near-max singles and doubles).
    /// </summary>
    public static string Intensity(double kg, double max) => max <= 0 || kg <= 0 ? "moderate" : (kg / max) switch
    {
        < 0.6 => "warmup", < 0.78 => "moderate", < 0.88 => "hard", _ => "heavy"
    };

    /// <summary>How hard a working set is. A light one is still a working set, so it never counts as a warm-up.</summary>
    public static string WorkingIntensity(double kg, double max, double? heaviestKg) =>
        heaviestKg is > 0 && kg > heaviestKg.Value + 1e-9 ? "pr" : Intensity(kg, max) is var share && share == "warmup" ? "moderate" : share;

    /// <summary>
    /// The difficulty of each working set of a workout: done sets by the weight lifted, the current one by its target and
    /// coming ones by the planned weight. A record counts once, for the first set that beats the heaviest weight so far.
    /// </summary>
    public static IReadOnlyList<string> SetIntensities(WorkoutSession workout, double max, double? heaviestKg)
    {
        var grades = new List<string>();
        var done = workout.Sets.Where(set => !set.Warmup).ToList();
        for (var at = 0; at < workout.PlannedSets; at++)
        {
            var kg = at < done.Count ? done[at].Kg : at == done.Count && !workout.IsWarmup && workout.Target is { } target ? target.WeightKg : workout.PlannedKg;
            grades.Add(WorkingIntensity(kg, max, heaviestKg));
            if (at >= done.Count || done[at].Reps > 0) heaviestKg = Math.Max(heaviestKg ?? kg, kg);
        }
        return grades;
    }

    /// <summary>Two ramp-up sets before the first heavy lift of the day: about half the working weight for 8, then 70 percent for 5. A max check takes a third, 85 percent for 2.</summary>
    public static IReadOnlyList<(double Kg, int Reps)> WarmUps(PlanItem item, WeightLadder? ladder)
    {
        if (item.Kg <= 0) return [];
        double Snap(double kg) => ladder is { Weights.Count: > 0 } known ? known.Nearest(kg) : Math.Round(kg * 2) / 2;
        return [(Snap(item.Kg * 0.5), 8), (Snap(item.Kg * 0.7), 5), .. item.MaxCheck ? [(Snap(item.Kg * 0.85), 2)] : Array.Empty<(double, int)>()];
    }

    /// <summary>A planned set is a personal record when its weight is above the heaviest weight ever lifted for the exercise.</summary>
    public static bool Record(PlanItem item, double? heaviestKg) => heaviestKg is { } best && item.Kg > best + 1e-9 && item.Reps > 0;

    /// <summary>
    /// Energy of one MET-hour for this person. The textbook MET (1 kcal per kg per hour) overstates resting energy for women,
    /// older and heavier people, so the MET is corrected to the person's own resting rate (Mifflin-St Jeor), as Kozey and
    /// colleagues (2010) recommend. Falls back to body weight when the profile is missing.
    /// </summary>
    public static double MetHourKcal(Athlete athlete)
    {
        var kg = athlete.KgOrDefault;
        return athlete is { Person: { } person, Age: { } age } ? Nutrition.RestingKcal(person.Sex, kg, person.HeightCm, age) / 24 : kg;
    }

    /// <summary>
    /// Energy for one planned exercise from the Compendium of Physical Activities, whose lifting values are measured over
    /// whole sessions with their rests: 5 MET for big multi-joint lifts (vigorous), 3.5 MET for smaller ones (moderate),
    /// across the working time (about three seconds a rep; holds count their seconds) and the rest between sets.
    /// <paramref name="calibration"/> scales the result once measured sessions (a watch or strap) show how far off it is
    /// for this lifter.
    /// </summary>
    public static double Kcal(PlanItem item, Exercise exercise, double metHourKcal, double calibration = 1)
    {
        var reps = item.Reps == 0 ? 10 : item.Reps;
        var working = item.Sets * (exercise.Hold ? item.Reps : Math.Max(20, reps * 3));
        var resting = Math.Max(0, item.Sets - 1) * item.RestSeconds;
        return metHourKcal * Met(exercise) * (working + resting) / 3600.0 * calibration;
    }

    /// <summary>5 MET for big multi-joint lifts, 3.5 for smaller ones (and for a name that is not in the catalogue).</summary>
    public static double Met(Exercise? exercise) => exercise?.Compound == true ? 5.0 : 3.5;

    /// <summary>
    /// Energy for a logged exercise: its sets and the rests between them, from the times the sets were logged. A break over five
    /// minutes counts as five, and sets without times count about three seconds a rep with 90 seconds between them.
    /// </summary>
    public static double Kcal(LiftLog log, double metHourKcal)
    {
        double seconds = 0;
        LoggedSet? before = null;
        foreach (var set in log.Sets)
        {
            double work = set.Seconds ?? (log.InSeconds ? set.Reps : Math.Max(20, set.Reps * 3));
            seconds += before is null ? work : set.At is { } at && before.At is { } last && at >= last
                ? Math.Min((at - last).TotalSeconds, work + 300) : work + 90;
            before = set;
        }
        return metHourKcal * Met(ExerciseCatalog.All.FirstOrDefault(exercise => WorkoutRecents.Matches(log, exercise.Name))) * seconds / 3600.0;
    }
}

/// <summary>
/// Changes to the whole session, kept within what suits the day: one set more or fewer goes to the exercise with the fewest
/// (or comes from the one with the most), and five minutes more or fewer lengthens or shortens the rests. Each returns the
/// day unchanged when it has reached its limit.
/// </summary>
public static class PlanEdits
{
    public static (int Min, int Max) SetRange(DayType type) => type == DayType.Max ? (1, 3) : (1, 6);

    public static (int Min, int Max) RestRange(DayType type) => type switch
    {
        DayType.Max => (120, 300), DayType.Strength => (90, 300), _ => (45, 180)
    };

    public const int RestStep = 15, MinuteStep = 5;

    public static PlanDay Sets(PlanDay day, int direction)
    {
        var (min, max) = SetRange(day.Type);
        var open = day.Items.Select((item, index) => (item, index)).Where(pair => !pair.item.MaxCheck && (direction > 0 ? pair.item.Sets < max : pair.item.Sets > min)).ToList();
        if (open.Count == 0) return day;
        // More sets go to the earliest exercise with the fewest; fewer come from the latest with the most.
        var (_, at) = direction > 0 ? open.MinBy(pair => pair.item.Sets) : open.OrderByDescending(pair => pair.item.Sets).ThenByDescending(pair => pair.index).First();
        return day with { Items = day.Items.Select((item, index) => index == at ? item with { Sets = item.Sets + Math.Sign(direction) } : item).ToList() };
    }

    /// <summary>
    /// "Feeling strong today": one more set on each big lift, the next loadable weight at least 5 percent heavier and 15
    /// seconds less rest, each within the day's limits. When that weight is over 15 percent heavier, or there is none, two more
    /// reps take its place. Turning it off takes the same steps back.
    /// </summary>
    const double MostStrongStep = 1.15;

    public static PlanDay Strong(PlanDay day, bool on, Func<Exercise, WeightLadder?> ladder)
    {
        if (day.Strong == on || day.Type == DayType.Rest) return day;
        var direction = on ? 1 : -1;
        var (setMin, setMax) = SetRange(day.Type);
        var (restMin, restMax) = RestRange(day.Type);
        var items = day.Items.Select(item =>
        {
            if (ExerciseCatalog.Find(item.Exercise) is not { } exercise) return item;
            var sets = exercise.Compound && !item.MaxCheck ? Math.Clamp(item.Sets + direction, setMin, setMax) : item.Sets;
            // Remember the rest before shortening, since a clamped step cannot be reversed from its result alone.
            var floor = Math.Min(restMin, Floor(item, day.Type));
            var rest = on ? Math.Min(restMax, Math.Max(Math.Min(floor, item.RestSeconds), item.RestSeconds - RestStep))
                : item.RestBeforeStrong ?? (item.RestSeconds < restMin ? item.RestSeconds
                    : Math.Clamp(item.RestSeconds + RestStep, restMin, restMax));
            var (kg, reps) = (item.Kg, item.Reps);
            if (kg > 0)
            {
                var target = on ? kg * 1.05 : kg / 1.05;
                var weights = ladder(exercise)?.Weights ?? [];
                var next = weights.Count == 0 ? Math.Round(target * 2) / 2
                    : on ? weights.Where(weight => weight >= target - 1e-9).DefaultIfEmpty(kg).Min()
                         : weights.Where(weight => weight <= target + 1e-9).DefaultIfEmpty(kg).Max();
                // An 8 kg kettlebell whose next one is 12 kg, or the heaviest weight owned: two more reps at the same weight instead.
                if (day.Type != DayType.Max && !item.MaxCheck && (Math.Abs(next - kg) < 1e-9 || Math.Max(next, kg) > Math.Min(next, kg) * MostStrongStep + 1e-9))
                    reps = Math.Max(1, reps + direction * (exercise.Hold ? 10 : 2));
                else kg = next;
            }
            return item with { Sets = sets, Reps = reps, RestSeconds = rest, Kg = kg, RestBeforeStrong = on ? item.RestSeconds : null };
        }).ToList();
        return day with { Items = items, Strong = on, Light = false };
    }

    /// <summary>
    /// The day to train. "Under the weather" takes one set off each exercise, 5 to 25 percent off the weight (about 10 where the
    /// loadable weights allow it) and adds 15 seconds of rest. Bodyweight work, holds and weights without a lighter step near
    /// them lose a fifth of their reps instead. A max check becomes three light sets of five. Every other day is the plan itself.
    /// </summary>
    public static PlanDay Shown(PlanDay day, Func<Exercise, WeightLadder?> ladder)
    {
        if (!day.Light || day.Type == DayType.Rest) return day;
        var type = day.Type == DayType.Max ? DayType.Strength : day.Type;
        var (_, restMax) = RestRange(type);
        return day with
        {
            Type = type,
            Items = day.Items.Select(planned =>
            {
                // A planned single is the estimated max: five reps with two in reserve sit at 84 percent of it.
                var item = day.Type == DayType.Max || planned.MaxCheck ? planned with { Sets = 4, Reps = 5, Kg = planned.Kg * 0.84, RestSeconds = 120 } : planned;
                var weights = item.Kg > 0 && ExerciseCatalog.Find(item.Exercise) is { } exercise ? ladder(exercise)?.Weights : null;
                var kg = item.Kg > 0 ? Lighter(item.Kg, weights) : null;
                // 84 percent of a max is seldom a weight the lifter has.
                if (kg is null && item.Kg > 0 && weights is { Count: > 0 }) item = item with { Kg = LoadSteps.Down(item.Kg, weights) };
                return item with
                {
                    Sets = Math.Max(1, item.Sets - 1), RestSeconds = Math.Min(restMax, item.RestSeconds + RestStep),
                    Kg = kg ?? item.Kg, Reps = kg is null ? (int)Math.Round(item.Reps * 0.8) : item.Reps
                };
            }).ToList()
        };
    }

    // The loadable weight nearest to 90 percent, or null when none lies between 75 and 95 percent.
    static double? Lighter(double kg, IReadOnlyList<double>? weights) => weights is not { Count: > 0 } ? Math.Round(kg * 0.9 * 2) / 2
        : weights.Where(weight => weight >= kg * 0.75 && weight <= kg * 0.95).OrderBy(weight => Math.Abs(weight - kg * 0.9)).Select(weight => (double?)weight).FirstOrDefault();

    /// <summary>Marks a day "Under the weather" or takes the mark off. A strong day loses its extra load first.</summary>
    public static PlanDay Light(PlanDay day, bool on, Func<Exercise, WeightLadder?> ladder) =>
        day.Type == DayType.Rest ? day : Strong(day, false, ladder) with { Light = on };

    // The shortest rest an exercise may reach: the day's floor, or its own planned rest when that is shorter.
    static int Floor(PlanItem item, DayType type) => ExerciseCatalog.Find(item.Exercise) is { } exercise ? PlanEngine.Rest(exercise, type) : int.MaxValue;

    public static PlanDay Minutes(PlanDay day, int direction)
    {
        var (min, max) = RestRange(day.Type);
        var target = PlanEngine.Minutes(day) + Math.Sign(direction) * MinuteStep;
        var current = day;
        while (direction > 0 ? PlanEngine.Minutes(current) < target : PlanEngine.Minutes(current) > target)
        {
            var next = current with { Items = current.Items.Select(item =>
            {
                var floor = Math.Min(min, Floor(item, day.Type));
                var rest = Math.Clamp(item.RestSeconds + Math.Sign(direction) * RestStep, Math.Min(floor, item.RestSeconds), Math.Max(max, item.RestSeconds));
                int? before = item.RestBeforeStrong is { } original
                    ? Math.Clamp(original + rest - item.RestSeconds, Math.Min(floor, original), Math.Max(max, original)) : null;
                return item with { RestSeconds = rest, RestBeforeStrong = before };
            }).ToList() };
            // Every rest is at its limit: a set more or less changes the time instead.
            if (next.Items.SequenceEqual(current.Items)) next = Sets(current, direction);
            if (next.Items.SequenceEqual(current.Items)) break;
            current = next;
        }
        return current;
    }
}
