using System.Globalization;
using System.Text;
using FamilyHub.Client.Core;

/// <summary>
/// A household trains for 26 weeks through the app's own code: two men in their twenties, a woman in her twenties, a man and a
/// woman in their fifties, and someone unfit who cannot do a push-up yet and manages about 20 squats. They live like people do:
/// they skip days and whole weeks, train extra, have bad and strong days, gain and lose weight, and move between a gym and home.
/// Their true strength per muscle group is consistent across exercises, so a plan can be judged against what they can really do.
/// Set FITNESS_HOUSEHOLD_REPORT to a file path to write the plans and every problem found.
/// </summary>
internal static class FitnessHouseholdChecks
{
    static readonly string[] Gym = ["barbell", "bench", "cable", "dumbbell", "legpress", "machine", "plates", "pullup-bar", "rack", "box", "kettlebell", "rope", "mat", "ez-bar"];
    static readonly string[] Home = ["bands", "bench", "dumbbell", "kettlebell", "mat"];
    // Work with a landing or a hop: knees, ankles and backs in their fifties do better without it.
    static readonly HashSet<string> Impact = ["box-jump", "jump-squat", "burpee", "jump-rope"];

    /// <param name="Push">Push-ups they can really do.</param>
    /// <param name="Squats">Bodyweight squats they can really do.</param>
    /// <param name="Upper">True strength against the app's intermediate standard, upper body; Lower the same for legs.</param>
    sealed record Person(string Name, string Sex, int Age, double Kg, double Cm, string Goal, string[] Owned, int[] Days, Dictionary<string, int> Answers,
        int Push, int Squats, double Upper, double Lower, double Skips, double Extras, double Eats, int Seed);

    static readonly Person[] People =
    [
        new("Adam", "male", 24, 78, 180, "strength", Gym, [0, 1, 3, 4], new() { ["push"] = 4, ["pull"] = 2, ["squat"] = 3, ["plank"] = 2 }, 32, 45, 1.05, 1.0, 0.1, 0.1, 0, 1),
        new("Ben", "male", 22, 94, 183, "lose", Gym, [0, 2, 4], new() { ["push"] = 2, ["pull"] = 1, ["squat"] = 3, ["plank"] = 1 }, 12, 30, 0.8, 0.85, 0.35, 0.05, 250, 2),
        new("Lily", "female", 23, 60, 166, "strength", Home, [1, 3, 5], new() { ["push"] = 1, ["squat"] = 4, ["plank"] = 1 }, 3, 60, 0.8, 1.0, 0.15, 0.15, 0, 3),
        new("Frank", "male", 54, 95, 176, "lose", Home, [0, 3], new() { ["push"] = 2, ["squat"] = 2, ["plank"] = 1 }, 10, 25, 0.75, 0.7, 0.2, 0, 100, 4),
        new("Judith", "female", 52, 71, 164, "maintain", Gym, [1, 4], new() { ["push"] = 1, ["pull"] = 0, ["squat"] = 2, ["plank"] = 1 }, 2, 20, 0.7, 0.7, 0.15, 0.05, 0, 5),
        new("Unfit", "male", 35, 108, 178, "lose", Home, [0, 2, 4], new() { ["push"] = 0, ["squat"] = 2, ["plank"] = 0 }, 0, 20, 0.5, 0.55, 0.25, 0, 0, 6)
    ];

    public static int Run()
    {
        var checks = 0;
        var report = new StringBuilder("# Household, 26 weeks\n");
        var problems = new List<string>();
        var shared = Shared();
        checks += Carried();
        foreach (var person in People) checks += Live(person, report, problems, shared);
        report.Append("\n# Problems\n\n");
        foreach (var kind in problems.GroupBy(problem => problem[..problem.IndexOf(':')]).OrderBy(kind => kind.Key))
        {
            report.Append(CultureInfo.InvariantCulture, $"\n## {kind.Key} ({kind.Count()})\n\n");
            foreach (var line in kind.GroupBy(problem => problem).Take(40)) report.Append("- ").Append(line.Key).Append(line.Count() > 1 ? $" (x{line.Count()})" : "").Append('\n');
        }
        if (Environment.GetEnvironmentVariable("FITNESS_HOUSEHOLD_REPORT") is { Length: > 0 } path) File.WriteAllText(path, report.ToString());
        if (problems.Where(problem => !problem.StartsWith("Too ")).ToList() is { Count: > 0 } wrong) throw new Exception($"Household: {wrong.Count} problems, first {wrong[0]}");
        return checks;
    }

    // The most reps of a bodyweight exercise, from the push-ups and squats they can do.
    static double BodyReps(Person person, Exercise exercise, double growth) => growth * exercise.Id switch
    {
        "wall-push-up" => 12 + person.Push * 4, "incline-push-up" => 6 + person.Push * 2, "knee-push-up" => 4 + person.Push * 1.7,
        "push-up" => person.Push, "decline-push-up" => person.Push * 0.75, "diamond-push-up" => person.Push * 0.65, "archer-push-up" => person.Push * 0.25,
        "pike-push-up" => person.Push * 0.45, "bench-dip" => 2 + person.Push * 1.1, "dip" => person.Push * 0.4, "burpee" => Math.Min(person.Push, person.Squats * 0.5),
        "sit-to-stand" => person.Squats * 1.4, "air-squat" => person.Squats, "split-squat" => person.Squats * 0.55, "bulgarian-split-squat" => person.Squats * 0.35,
        "jump-squat" => person.Squats * 0.5, "pistol-squat" => (person.Squats - 40) * 0.1, "step-up" => person.Squats * 0.8, "box-jump" => person.Squats * 0.4,
        "negative-pull-up" => person.Push * 0.45, "doorway-row" => 8 + person.Push, "pull-up" or "chin-up" => person.Push < 15 ? 0 : person.Push * 0.3, "band-pull-up" => person.Push * 0.6,
        "leg-raise" or "toes-to-bar" => person.Push * 0.35, "hanging-knee-raise" => person.Push * 0.7, "v-up" => person.Push * 0.6, "ab-wheel" => person.Push * 0.5,
        _ => 14 + person.Upper * 12
    };

    // A lift logged on one day sets the weight of similar ones on another, and says nothing about the rest.
    static int Carried()
    {
        var now = At(new(2027, 3, 1), 12);
        var athlete = new Athlete(new(2027, 3, 1), new(new(2000, 1, 1), "male", 180), null, new(80, WeightSource.Setup, new(2027, 1, 1)), []);
        LiftLog Did(string name, double kg, int daysAgo) => new(now.AddDays(-daysAgo), name, [new(kg, 8, 1, false), new(kg, 8, 1, false)]);
        var before = LiftEstimates.Maxes([], athlete, null, now);
        var after = LiftEstimates.Maxes([Did("Bench press", 90, 4), Did("Leg press", 300, 4)], athlete, null, now);
        if (after["floor-press"] < before["floor-press"] * 1.5) throw new Exception("A strong bench press raises the floor press");
        if (after["overhead-press"] <= before["overhead-press"]) throw new Exception("With no overhead lift logged, the bench press speaks for it");
        if (after["squat"] != before["squat"] || after["barbell-row"] != before["barbell-row"]) throw new Exception("A leg press says nothing about a squat, nor a bench press about a row");
        var weak = LiftEstimates.Maxes([Did("Bench press", 25, 4)], athlete, null, now);
        if (weak["incline-barbell-press"] >= before["incline-barbell-press"]) throw new Exception("A light bench press lowers the incline press");
        return 4;
    }

    // What people bring home: a plan from a gym trainer with machines the house lacks, a hard one from someone in their twenties, and one of short heavy sets.
    static IReadOnlyList<SavedWorkout> Shared()
    {
        SavedWorkout[] made =
        [
            new("a", "Gym trainer", [new("lat-pulldown", 3, 10), new("leg-press", 3, 12), new("machine-chest-press", 3, 10), new("seated-leg-curl", 3, 12), new("cable-pushdown", 3, 12), new("plank", 3, 45)], true),
            new("b", "Burner", [new("box-jump", 4, 10), new("burpee", 3, 12), new("push-up", 3, 15), new("jump-rope", 3, 60), new("pull-up", 3, 8), new("toes-to-bar", 3, 10)], true),
            new("c", "Heavy", [new("squat", 5, 5), new("bench-press", 5, 5), new("barbell-row", 5, 5)], true)
        ];
        return SavedWorkout.Read(made.Select(workout => workout.Entry(DateTimeOffset.UnixEpoch.AddDays(1)).ToEntry()));
    }

    static int Live(Person person, StringBuilder report, List<string> problems, IReadOnlyList<SavedWorkout> shared)
    {
        var checks = 0;
        void Expect(bool value, string kind, string message) { checks++; if (!value) problems.Add($"{kind}: {person.Name}, {message}"); }
        var random = new Random(person.Seed * 7919);
        double Noise(double spread) => spread * (random.NextDouble() + random.NextDouble() - 1);
        var start = new DateOnly(2027, 1, 4);
        var state = new FitnessState
        {
            Person = new(start.AddYears(-person.Age).AddDays(-40), person.Sex, person.Cm),
            Choices = Choices(person, person.Owned),
            Target = new(person.Goal, start, start.AddDays(26 * 7), person.Kg, person.Goal == "lose" ? person.Kg * 0.9 : null)
        };
        state.AddWeighIn(person.Kg, At(start, 7));
        var trueKg = person.Kg;
        var growth = new Dictionary<string, double>();
        var quirks = new Dictionary<string, double>();
        var logs = new List<LiftLog>();
        report.Append(CultureInfo.InvariantCulture, $"\n# {person.Name}, {person.Age}, {person.Sex}, {person.Kg} kg, {person.Goal}; {person.Push} push-ups, {person.Squats} squats\n");
        var shown = 0; var sessions = 0; var weightFaults = 0;
        var cardio = new List<(DateOnly Date, CardioProgram Program)>(); var offered = new Dictionary<string, int>();

        for (var day = 0; day < 26 * 7; day++)
        {
            var date = start.AddDays(day);
            var now = At(date, 17);
            // Weight drifts with the goal and how they really eat; most mornings they step on the scale.
            var energy = Nutrition.Target(state.AthleteOn(date))!;
            trueKg += (energy.Kcal + person.Eats + Noise(400) - Nutrition.MaintenanceKcal(person.Sex, trueKg, person.Cm, person.Age, person.Days.Length)) / Nutrition.KcalPerKg;
            if (random.NextDouble() < 0.5) state.AddWeighIn(Math.Round(trueKg + Noise(0.8), 1), At(date, 7));
            // Week 9 and 10 away, and week 17 ill.
            var away = day / 7 is 9 or 10;
            var entries = logs.Select(log => FitnessRecords.Lift(log).ToEntry()).ToList();
            var context = state.Choices!.Context.WithProgress(entries, person.Age)!;
            var athlete = state.AthleteOn(date);
            var maxes = LiftEstimates.Maxes(logs, athlete, state.Choices.Strength, now);
            var week = MusclePlan.Current(state, date, maxes, context);
            var today = state.DayFor(week, logs, PlanEngine.TrainingDay(week.Days.Where(item => item.Type != DayType.Rest).Select(item => item.Day), logs.Select(log => log.When), start, date), date);
            week = LiftProgression.Refresh(week, today, logs, context, now, maxes);
            state.Week = week;
            if (day % 7 == 0)
            {
                Expect(week.Days.Count(item => item.Type != DayType.Rest) == person.Days.Length, "Missing day", $"week {day / 7} has {week.Days.Count(item => item.Type != DayType.Rest)} of {person.Days.Length} workouts");
                var groups = week.Days.SelectMany(item => item.Items).Select(item => ExerciseCatalog.Find(item.Exercise)!.Group).ToHashSet();
                foreach (var needed in new[] { "chest", "back", "legs" }) Expect(groups.Contains(needed), "Missing muscle", $"week {day / 7} trains no {needed}");
                if (day / 7 is 0 or 1 or 3 or 8 or 25)
                {
                    report.Append(CultureInfo.InvariantCulture, $"\nWeek {day / 7}, {athlete.Kg:0.0} kg\n\n");
                    foreach (var item in week.Days.Where(item => item.Type != DayType.Rest))
                        report.Append(CultureInfo.InvariantCulture, $"- {item.Day} {item.Type} {PlanEngine.Focus(item)}, {PlanEngine.Minutes(item)} min: {string.Join(", ", item.Items.Select(one => $"{ExerciseCatalog.Find(one.Exercise)!.Name} {one.Sets}x{one.Reps}{(one.Kg > 0 ? $" {one.Kg:0.#} kg" : "")}"))}\n");
                }
            }
            var plan = week.Days[today];
            if (plan.Type == DayType.Rest || logs.Any(log => DateOnly.FromDateTime(log.When.LocalDateTime) == date)) continue;
            var planned = person.Days.Contains(day % 7);
            if (away || day / 7 == 17 || random.NextDouble() < (planned ? person.Skips : 1 - Math.Max(person.Extras, 0.4))) continue;
            sessions++;
            Expect(PlanEngine.Minutes(plan) <= 90 && (plan.Type == DayType.Max || PlanEngine.Minutes(plan) >= 15), "Length", $"{date:MM-dd} {plan.Type} day lasts {PlanEngine.Minutes(plan)} min");
            var squat = context.Level("squat");
            var suggestion = CardioAdvice.Suggest(athlete, squat, plan, cardio.Select(run => run.Date).ToHashSet());
            var peak = suggestion?.Blocks.Max(block => block.SpeedKmh) ?? 0;
            offered[suggestion?.Name ?? "none"] = offered.GetValueOrDefault(suggestion?.Name ?? "none") + 1;
            if (person.Age >= 50 || person.Name == "Unfit") Expect(peak < 5.5, "Cardio too hard", $"{suggestion?.Name} suggested");
            if (person.Goal is "lose" or "maintain") Expect(suggestion is not null, "Cardio missing", $"nothing suggested on a {PlanEngine.Focus(plan)} day");
            if (peak >= 5.5) Expect(PlanEngine.Focus(plan) != "legs" && !cardio.Any(run => run.Date == date.AddDays(-1)), "Cardio too hard", "jogging after legs or two days in a row");
            if (suggestion is not null && random.NextDouble() < 0.6) cardio.Add((date, suggestion));
            // Every few weeks they train someone else's workout instead of their own.
            if (sessions % 9 == 4)
            {
                var borrowed = shared[sessions / 9 % shared.Count];
                var mine = borrowed.For(today, state.Choices, maxes, context);
                report.Append(CultureInfo.InvariantCulture, $"\nBorrowed \"{borrowed.Name}\": {string.Join(", ", mine.Items.Select(one => $"{ExerciseCatalog.Find(one.Exercise)!.Name} {one.Sets}x{one.Reps}{(one.Kg > 0 ? $" {one.Kg:0.#} kg" : "")}{(one.InsteadOf is { } from ? $" (instead of {ExerciseCatalog.Find(from)!.Name})" : "")}"))}\n");
                Expect(mine.Items.Count == borrowed.Items.Count, "Shared workout", $"{borrowed.Name} lost an exercise");
                Expect(borrowed.Items.Select(item => ExerciseCatalog.Find(item.Exercise)!.Group).SequenceEqual(mine.Items.Select(item => ExerciseCatalog.Find(item.Exercise)!.Group)), "Shared workout", $"{borrowed.Name} trains other muscles");
                Expect(SavedWorkout.From(mine, "Copy").Items.Select(item => item.Exercise).SequenceEqual(borrowed.Items.Select(item => item.Exercise)), "Shared workout", "a saved copy keeps the original exercises");
                plan = mine;
            }
            var form = 1 + Noise(0.05);
            foreach (var item in plan.Items)
            {
                var exercise = ExerciseCatalog.Find(item.Exercise)!;
                var where = $"{exercise.Name} on a {plan.Type} day";
                shown++;
                Expect(exercise.Possible(person.Owned), "Equipment", where);
                if (person.Age >= 50) Expect(!Impact.Contains(exercise.Id), "Impact over 50", where);
                if (person.Age >= 50) Expect(plan.Type != DayType.Max, "Max check over 50", where);
                var gain = growth.GetValueOrDefault(exercise.Group, 1);
                var lower = StrengthScaling.LowerBody(exercise.Id);
                if (plan.Type == DayType.Max && exercise.Weighted) Expect(logs.Any(log => WorkoutRecents.Matches(log, exercise.Name)), "Max check of an unknown lift", where + $" at {item.Kg} kg");
                if (exercise is { Hold: true, Loaded: false })
                {
                    // The plank answer is how long they last, and it grows with training.
                    var hold = exercise.Conditioning ? 90 : new[] { 14, 35, 80 }[person.Answers["plank"]] * (1 + sessions / 80.0);
                    Expect(hold >= item.Reps * 0.8, "Too hard", $"{where}: asks {item.Reps} s, can hold {hold:0} s");
                    logs.Add(new(now, exercise.Name, Enumerable.Repeat(new LoggedSet(0, (int)Math.Min(hold, item.Reps), 1, false, Goal: new(0, item.Reps)), item.Sets).ToList(), Timed: true));
                }
                if (exercise.Hold) continue;
                if (exercise.Bodyweight)
                {
                    var most = BodyReps(person, exercise, gain) * form;
                    var asked = item.Reps == 0 ? 1 : item.Reps;
                    Expect(most >= asked * 0.6, "Too hard", $"{where}: asks {item.Sets}x{asked}, can do {Math.Max(0, most):0}");
                    logs.Add(new(now, exercise.Name, Enumerable.Range(0, item.Sets).Select(set => new LoggedSet(0, (int)Math.Clamp(Math.Min(item.Reps == 0 ? 99 : item.Reps, most - set), 0, 100), most - set - item.Reps >= 3 ? 3 : most - set - item.Reps >= 1 ? 1 : 0, false)).ToList()));
                    if (logs[^1].Working.All(set => set.Reps == 0)) logs.RemoveAt(logs.Count - 1);
                    continue;
                }
                Expect(item.Kg > 0, "No weight", where);
                if (item.Kg <= 0) continue;
                var quirk = quirks.TryGetValue(exercise.Id, out var known) ? known : quirks[exercise.Id] = 1 + Noise(0.12);
                var trueMax = LiftEstimates.StartingMax(exercise, person.Kg, person.Sex, new Dictionary<string, int> { ["push"] = 3, ["pull"] = 2, ["squat"] = 3 })!.Value * (lower ? person.Lower : person.Upper) * gain * quirk * form;
                var weights = context.LadderFor(exercise).Weights;
                var can = 30 * (trueMax / item.Kg - 1);
                var seen = logs.Count(log => WorkoutRecents.Matches(log, exercise.Name));
                if (plan.Type != DayType.Max)
                {
                    Expect(item.Reps >= 4, "Very few reps", $"{where}: {item.Sets}x{item.Reps} at {item.Kg} kg (lightest {weights[0]} kg)");
                    Expect(can >= item.Reps - (seen == 0 ? 3 : 2), seen == 0 ? "Too heavy, first time" : "Too heavy, known lift", $"{where}: {item.Kg} kg x {item.Reps}, true max {trueMax:0.#} kg");
                    var ideal = trueMax / (1 + (item.Reps + 2) / 30.0);
                    Expect(item.Kg >= ideal * (seen == 0 ? 0.6 : 0.7) || weights.All(weight => weight <= item.Kg + 0.01 || weight > ideal * 0.9), seen == 0 ? "Too light, first time" : "Too light, known lift", $"{where}: {item.Kg} kg x {item.Reps}, true max {trueMax:0.#} kg");
                }
                var workout = new WorkoutSession(exercise.Name, item.Kg, LiftProgression.Estimate(logs.Where(log => WorkoutRecents.Matches(log, exercise.Name)), now), now,
                    new LiftEngine(TargetReps: Math.Max(1, item.Reps), MaxSets: item.Sets, Weights: weights, StepShare: LoadSteps.Share(exercise)));
                while (workout.IsWarmup) workout.SkipWarmup();
                for (var set = 0; !workout.IsFinished && workout.Target is { } target; set++)
                {
                    var limit = (int)Math.Floor(30 * (trueMax / target.WeightKg - 1) + 1e-9) - set;
                    var reps = Math.Clamp(Math.Min(target.Reps, limit), 0, 40);
                    workout.Log(target.WeightKg, reps, WorkoutMoments.RirChoice(Math.Max(0, limit - reps)), at: now.AddMinutes(set * 3));
                }
                logs.Add(workout.Result());
            }
            foreach (var group in plan.Items.Select(item => ExerciseCatalog.Find(item.Exercise)!.Group).Distinct())
                growth[group] = Math.Min(1.35, growth.GetValueOrDefault(group, 1) + (person.Age >= 50 ? 0.004 : 0.007));
        }
        report.Append(CultureInfo.InvariantCulture, $"\n{sessions} workouts, {shown} exercises; ends at {trueKg:0.0} kg. Cardio offered: {string.Join(", ", offered.Select(item => $"{item.Key} x{item.Value}"))}\n");
        // Bodies differ from any estimate, so a few weights miss; the plan has to be right nearly always.
        weightFaults = problems.Count(problem => problem.StartsWith("Too ") && problem.Contains($": {person.Name},"));
        if (weightFaults > shown * 0.04) problems.Add($"Weights: {person.Name}, {weightFaults} of {shown} exercises missed");
        return checks;
    }

    static FitnessSetupChoices Choices(Person person, string[] owned) => new(person.Days,
        MuscleGroups.All.Select(group => (group, ids: ExerciseCatalog.Available(group, owned)
                .Select(exercise => exercise.Chain is { } chain ? ExerciseCatalog.AtLevel(chain, StrengthCheck.Level(chain, person.Answers), owned) ?? exercise : exercise)
                .Select(exercise => exercise.Id).Distinct().Order().ToList()))
            .Where(item => item.ids.Count > 0).ToDictionary(item => item.group, item => (IReadOnlyList<string>)item.ids),
        [], owned, null, person.Answers, new(20, new Dictionary<double, int> { [1.25] = 2, [2.5] = 2, [5] = 2, [10] = 4, [20] = 4 }, Enumerable.Range(1, 15).ToDictionary(at => at * 2.5, _ => 2)));

    static DateTimeOffset At(DateOnly date, int hour) => new(date.ToDateTime(new TimeOnly(hour, 0)), TimeSpan.Zero);
}
