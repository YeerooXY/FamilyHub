using System.Globalization;
using System.Text;
using FamilyHub.Client.Core;

/// <summary>
/// Seven simulated people use the fitness app for 30 weeks through the app's own code: setup advice (BMI, goal, warnings), the
/// weekly plan, the weight trend from noisy morning weigh-ins, the daily calorie target and every lift session. Their body weight
/// follows what they eat (7700 kcal per kg, about 150 kcal a day of error) and their strength grows toward a personal ceiling.
/// Set FITNESS_PEOPLE_REPORT to a file path to write the weekly tables.
/// </summary>
internal static class FitnessPeopleChecks
{
    static readonly string[] Gym = ["barbell", "bench", "cable", "dumbbell", "legpress", "machine", "plates", "pullup-bar", "rack"];
    static readonly IReadOnlyDictionary<double, int> Plates = new Dictionary<double, int> { [1.25] = 2, [2.5] = 2, [5] = 2, [10] = 2, [15] = 2, [20] = 4 };
    static IReadOnlyDictionary<double, int> Dumbbells(double from, double to, double step) =>
        Enumerable.Range(0, (int)Math.Round((to - from) / step) + 1).ToDictionary(at => from + at * step, _ => 2);

    /// <summary>
    /// One person. Wish is the goal they would pick; Factor is their true strength over the setup estimate and Ceiling how far
    /// training takes it; Burn is how far their real maintenance sits from the formula.
    /// </summary>
    sealed record Person(string Name, string Sex, double Kg, double Cm, int Age, string Wish, double? WishKg, int? WishWeeks, string[] Owned, int[] Days,
        Dictionary<string, int> Strength, double Factor, double Ceiling, double Gain, double Burn, int Seed, KitInventory? Kit = null);

    public static int Run()
    {
        var checks = 0;
        var report = new StringBuilder("# Fitness people, 30 weeks\n");
        var people = new Person[]
        {
            new("Man, 100 kg, 166 cm, 30, treadmill only, wants 70 kg in 30 weeks", "male", 100, 166, 30, "lose", 70, 30, [], [],
                [], 1, 1, 0, 0.03, 101),
            new("Woman, 60 kg, 165 cm, 28, gym, intermediate", "female", 60, 165, 28, "strength", null, null, Gym, [0, 2, 4],
                new() { ["push"] = 3, ["pull"] = 1, ["squat"] = 3, ["plank"] = 2 }, 1.1, 1.2, 0.012, -0.02, 102, new(20, Plates, Dumbbells(2, 30, 2))),
            new("Man, 70 kg, 178 cm, 35, runner, home dumbbells", "male", 70, 178, 35, "strength", null, null, ["bench", "dumbbell", "pullup-bar"], [1, 4],
                new() { ["push"] = 2, ["pull"] = 2, ["squat"] = 3, ["plank"] = 2 }, 1.15, 1.35, 0.02, 0.04, 103, new(20, new Dictionary<double, int>(), Dumbbells(2.5, 25, 2.5))),
            new("Woman, 85 kg, 160 cm, 55, bands at home", "female", 85, 160, 55, "lose", null, null, ["bands", "mat"], [0, 3],
                new() { ["push"] = 0, ["pull"] = 0, ["squat"] = 1, ["plank"] = 0 }, 1, 1, 0, 0, 104),
            new("Man, 58 kg, 180 cm, 20, underweight, building muscle", "male", 58, 180, 20, "bulk", null, null, Gym, [0, 2, 4],
                new() { ["push"] = 1, ["pull"] = 0, ["squat"] = 2, ["plank"] = 1 }, 1.05, 1.5, 0.03, 0.02, 105, new(20, Plates, Dumbbells(2, 30, 2))),
            new("Man, 62 kg, 170 cm, 60, back after 10 years", "male", 62, 170, 60, "strength", null, null, ["bench", "dumbbell"], [0, 3],
                new() { ["push"] = 1, ["pull"] = 0, ["squat"] = 2, ["plank"] = 1 }, 1.3, 1.5, 0.025, -0.03, 106, new(20, new Dictionary<double, int>(), Dumbbells(1, 20, 1))),
            new("Girl, 15, 55 kg, 160 cm, gym, wants to lose weight", "female", 55, 160, 15, "lose", 50, 12, Gym, [1, 3, 5],
                new() { ["push"] = 1, ["pull"] = 0, ["squat"] = 2, ["plank"] = 1 }, 1.1, 1.4, 0.03, 0, 107, new(20, Plates, Dumbbells(2, 30, 2)))
        };
        try { foreach (var person in people) checks += Live(person, report); }
        finally { if (Environment.GetEnvironmentVariable("FITNESS_PEOPLE_REPORT") is { Length: > 0 } path) File.WriteAllText(path, report.ToString()); }
        return checks;
    }

    static int Live(Person person, StringBuilder report)
    {
        var checks = 0;
        void Check(bool value, string message) { if (!value) throw new Exception($"Fitness people, {person.Name}: {message}"); checks++; }
        var random = new Random(person.Seed);
        double Noise(double spread) => spread * Math.Sqrt(-2 * Math.Log(1 - random.NextDouble())) * Math.Cos(2 * Math.PI * random.NextDouble());
        var start = new DateOnly(2027, 1, 4);
        var birth = start.AddYears(-person.Age).AddDays(-40);

        // Setup: the goal step offers what suits the BMI and age; the person keeps their wish when it is offered.
        var bmi = GoalAdvice.Bmi(person.Kg, person.Cm);
        var type = GoalAdvice.Offered(person.Wish, bmi, person.Age) ? person.Wish : GoalAdvice.Suggested(bmi, person.Age).FirstOrDefault() ?? "strength";
        var target = person.WishKg is { } wished && type == person.Wish ? wished : GoalAdvice.DefaultTarget(type, person.Kg, person.Cm);
        var weeks = person.WishWeeks is { } wishedWeeks && type == person.Wish ? wishedWeeks : GoalAdvice.SuggestedWeeks(type, person.Kg, target);
        var warning = GoalAdvice.Check(type, person.Kg, target, person.Cm, weeks);
        var goal = new FitnessGoal(type, start, start.AddDays(weeks * 7), person.Kg, type is "lose" or "cut" or "bulk" ? target : null);
        report.Append(CultureInfo.InvariantCulture, $"\n## {person.Name}\n\nBMI {bmi:0.0}; goal {type}, {target:0.#} kg in {weeks} weeks; warning {warning}.\n\n");

        var owned = person.Owned;
        IEnumerable<Exercise> Picks(string group) => ExerciseCatalog.Available(group, owned)
            .Select(exercise => exercise.Chain is { } chain ? ExerciseCatalog.AtLevel(chain, StrengthCheck.Level(chain, person.Strength), owned) ?? exercise : exercise)
            .DistinctBy(exercise => exercise.Id);
        var choices = new FitnessSetupChoices(person.Days, MuscleGroups.All.Select(group => (group, ids: Picks(group).Select(exercise => exercise.Id).Order().ToList()))
                .Where(item => item.ids.Count > 0).ToDictionary(item => item.group, item => (IReadOnlyList<string>)item.ids),
            owned.Length == 0 ? ["treadmill"] : [], owned, null, person.Strength, person.Kit);
        var context = choices.Context!;
        var state = new FitnessState { Person = new(birth, person.Sex, person.Cm), Choices = choices, Target = goal };
        state.AddWeighIn(person.Kg, new DateTimeOffset(start.ToDateTime(new TimeOnly(7, 0)), TimeSpan.Zero));

        var trueKg = person.Kg;
        var logs = new List<LiftLog>();
        var strength = new Dictionary<string, (double Max, double Ceiling)>();
        var last = new Dictionary<(string Exercise, int Reps), (DateOnly Day, double Base)>();
        var sessions = new Dictionary<string, int>();
        var reasons = new HashSet<EnergyReason>();
        var weekly = new List<(int Week, double TrueKg, EnergyTarget Energy)>();
        var athlete = state.AthleteOn(start);
        var startingMaxes = LiftEstimates.Maxes([], athlete, person.Strength, Moment(start, 6));
        EnergyTarget energy = null!;
        PlanWeek plan = null!;
        report.Append("| Week | Trend | True | Target kcal | Reason | Top lift |\n|---|---|---|---|---|---|\n");

        for (var day = 0; day <= 30 * 7; day++)
        {
            var date = start.AddDays(day);
            if (day % 7 == 0)
            {
                athlete = state.AthleteOn(date);
                energy = Nutrition.Target(athlete)!;
                Check(energy is not null, $"week {day / 7}: a calorie target exists");
                reasons.Add(energy.Reason);
                var floor = Math.Min(Nutrition.Floor(person.Sex), energy.MaintenanceKcal);
                Check(energy.Kcal >= floor - 5, $"week {day / 7}: {energy.Kcal} kcal is under the floor {floor}");
                var cap = Math.Min(Nutrition.MaxDeficit, Nutrition.MaxWeeklyLoss * athlete.Kg!.Value * Nutrition.KcalPerKg / 7);
                Check(energy.MaintenanceKcal - energy.Kcal <= cap + 10, $"week {day / 7}: a {energy.MaintenanceKcal - energy.Kcal} kcal deficit is over the {cap:0} cap");
                if (athlete.Minor || athlete.Bmi < GoalAdvice.Underweight)
                    Check(energy.Kcal >= energy.MaintenanceKcal, $"week {day / 7}: no deficit under 18 or under BMI 18.5");
                if (athlete.Weight is { Source: WeightSource.Trend } trend)
                    Check(Math.Abs(trend.Kg - trueKg) <= 1.5, $"week {day / 7}: the trend {trend.Kg} kg follows the true weight {trueKg:0.0} kg");
                weekly.Add((day / 7, trueKg, energy));
                if (day == 30 * 7) break;

                var maxes = LiftEstimates.Maxes(logs, athlete, person.Strength, Moment(date, 6));
                plan = MusclePlan.Current(state, date, maxes, context);
                state.Week = plan;
                foreach (var item in plan.Days.SelectMany(planned => planned.Items))
                {
                    var exercise = ExerciseCatalog.Find(item.Exercise);
                    Check(exercise is not null && exercise.Possible(owned), $"week {day / 7}: {item.Exercise} needs equipment the person does not own");
                    if (item.Kg > 0 && context.LadderFor(exercise!).Weights is { Count: > 0 } weights)
                        Check(weights.Any(kg => Math.Abs(kg - item.Kg) < 1e-6), $"week {day / 7}: {item.Kg} kg of {item.Exercise} cannot be loaded");
                }
                if (athlete.Minor) Check(plan.Days.All(planned => planned.Items.All(item => !item.MaxCheck)), $"week {day / 7}: no max check under 18");
                var top = logs.GroupBy(log => log.Exercise).OrderByDescending(group => group.Count()).FirstOrDefault();
                report.Append(CultureInfo.InvariantCulture, $"| {day / 7} | {athlete.Kg:0.0} kg | {trueKg:0.0} kg | {energy.Kcal} of {energy.MaintenanceKcal} | {energy.Reason} | {(top is null ? "" : $"{top.Key} {top.Last().Working.Max(set => set.Kg):0.#} kg")} |\n");
            }

            // Eating and weighing: the true weight moves with the energy balance; weigh-ins on about 5 mornings in 7.
            var burn = Nutrition.MaintenanceKcal(person.Sex, trueKg, person.Cm, person.Age, person.Days.Length) * (1 + person.Burn);
            trueKg += (energy.Kcal + Noise(150) - burn) / Nutrition.KcalPerKg;
            if (random.NextDouble() < 0.72)
            {
                var reading = Math.Round(trueKg + Noise(0.5) + (random.NextDouble() < 0.05 ? 1.5 : 0), 1);
                state.AddWeighIn(reading, Moment(date, 6 + random.Next(3)));
            }

            // Training: every lift on today's plan, from the weights the app plans for today.
            var index = date.DayNumber - plan.Monday.DayNumber;
            if (plan.Days.FirstOrDefault(planned => planned.Day == index) is not { Type: not DayType.Rest and not DayType.Max } today) continue;
            var now = Moment(date, 17);
            var fresh = LiftProgression.Refresh(plan, index, logs, context, now).Days.First(planned => planned.Day == index);
            foreach (var item in fresh.Items)
            {
                if (ExerciseCatalog.Find(item.Exercise) is not { Bodyweight: false, Hold: false } exercise || item.Kg <= 0) continue;
                var weights = context.LadderFor(exercise).Weights;
                var share = LoadSteps.Share(exercise);
                var baseReps = PlanEngine.BaseReps(fresh.Type, exercise);
                if (!strength.TryGetValue(exercise.Id, out var body))
                {
                    var estimate = startingMaxes.TryGetValue(exercise.Id, out var known) ? known : item.Kg * (1 + (item.Reps + 4) / 30.0);
                    body = strength[exercise.Id] = (estimate * person.Factor, estimate * person.Factor * person.Ceiling);
                }
                var count = sessions[exercise.Id] = sessions.GetValueOrDefault(exercise.Id) + 1;
                if (!item.MaxCheck && last.TryGetValue((exercise.Id, baseReps), out var before) && date.DayNumber - before.Day.DayNumber <= 14)
                    Check(item.Kg <= LoadSteps.Up(before.Base, weights, share) + 1e-9,
                        $"{date}: {exercise.Name} jumps from {before.Base} kg to {item.Kg} kg x {item.Reps}, more than one step (last time: {Sets(logs.Last(log => WorkoutRecents.Matches(log, exercise.Name)))})");
                if (count > 2 && !item.MaxCheck)
                    Check(item.Kg <= body.Max / (1 + (item.Reps - 2) / 30.0) + 1e-9,
                        $"{date}: {item.Kg} kg x {item.Reps} of {exercise.Name} on a {fresh.Type} day is too heavy for a {body.Max:0.0} kg max (before: {string.Join(" | ", logs.Where(log => WorkoutRecents.Matches(log, exercise.Name)).TakeLast(3).Select(log => $"{log.When:MM-dd} {Sets(log)}"))})");

                var mine = logs.Where(log => WorkoutRecents.Matches(log, exercise.Name)).ToList();
                var workout = new WorkoutSession(exercise.Name, item.Kg, LiftProgression.Estimate(mine, now), now,
                    new LiftEngine(TargetReps: item.Reps, MaxSets: item.Sets, Weights: weights, StepShare: share));
                while (workout.IsWarmup) workout.SkipWarmup();
                var todayMax = body.Max * (1 + (random.NextDouble() - 0.5) * 0.06);
                var setNumber = 0;
                var hard = 0;
                while (!workout.IsFinished && workout.Target is { } set)
                {
                    var toFailure = (int)Math.Floor(30 * (todayMax / set.WeightKg - 1)) - setNumber;
                    var reps = Math.Clamp(Math.Min(set.Reps, toFailure), 0, 30);
                    var left = Math.Max(0, toFailure - reps);
                    if (reps >= 5 && left <= 4) hard++;
                    workout.Log(set.WeightKg, reps, WorkoutMoments.RirChoice(left), at: now.AddMinutes(setNumber * 3));
                    if (++setNumber >= item.Sets && !workout.IsFinished) workout.Finish();
                }
                var log = workout.Result();
                logs.Add(log);
                var done = log.Working.Where(done => done.Reps >= item.Reps).Select(done => done.Kg).DefaultIfEmpty(0).Max();
                if (!item.MaxCheck) last[(exercise.Id, baseReps)] = (date, Math.Max(item.Kg, done));
                if (hard >= 2) strength[exercise.Id] = (body.Max + (body.Ceiling - body.Max) * person.Gain * 4, body.Ceiling);
            }
        }

        // Thirty weeks on: believable weight change for the goal, and lifts that track and follow the true strength.
        var weeklyLoss = weekly.Zip(weekly.Skip(4)).Select(pair => (pair.First.TrueKg - pair.Second.TrueKg) / pair.First.TrueKg / 4).ToList();
        Check(weeklyLoss.All(loss => loss <= Nutrition.MaxWeeklyLoss * 1.15), $"loses at most about 1 percent a week (fastest {weeklyLoss.Max():P2})");
        var final = weekly[^1];
        switch (person.Seed)
        {
            case 101:
                Check(warning == TargetWarning.TooFast && GoalAdvice.FewestWeeks("lose", 100, 70) == 44, "100 to 70 kg in 30 weeks is flagged as too fast");
                Check(weekly[0].Energy.Reason == EnergyReason.Pace && weekly[0].Energy.MaintenanceKcal - weekly[0].Energy.Kcal == 750, "the first weeks take off 750 kcal a day and say the goal will take longer");
                Check(final.TrueKg is > 78 and < 86, $"30 weeks at the capped deficit take off 14 to 22 kg (ends at {final.TrueKg:0.0} kg)");
                Check(final.Energy.Reason == EnergyReason.Ended, "on the end date the target returns to maintenance");
                Check(person.Days.Length == 0 && logs.Count == 0, "a treadmill-only plan has no lift sessions");
                break;
            case 104:
                Check(type == "lose" && GoalAdvice.Suggested(bmi, person.Age).SequenceEqual(["lose"]) && warning == TargetWarning.None, "BMI 33 suggests losing weight, at a pace the target allows");
                Check(Math.Abs(target - 76.5) < 0.01 && reasons.Contains(EnergyReason.Reached), $"she reaches 76.5 kg and the target keeps it ({string.Join(", ", reasons)})");
                Check(Math.Abs(final.TrueKg - 76.5) <= 1.5, $"she ends near 76.5 kg ({final.TrueKg:0.0})");
                break;
            case 105:
                Check(type == "bulk" && !GoalAdvice.Offered("lose", bmi, person.Age) && GoalAdvice.Suggested(bmi, person.Age).SequenceEqual(["bulk"]), "under BMI 18.5 a bulk is suggested and losing is not offered");
                Check(weekly.All(item => item.Energy.Kcal >= item.Energy.MaintenanceKcal), "an underweight lifter never gets a deficit");
                Check(final.TrueKg is >= 60 and <= 62.5 && reasons.Contains(EnergyReason.Reached), $"the bulk reaches 60.9 kg and then holds ({final.TrueKg:0.0} kg)");
                break;
            case 107:
                Check(type == "strength" && !GoalAdvice.Offered("lose", bmi, person.Age), "under 18 losing weight is not offered");
                Check(weekly.All(item => item.Energy.Kcal >= item.Energy.MaintenanceKcal) && Math.Abs(final.TrueKg - person.Kg) <= 2.5, $"she eats at maintenance and keeps her weight ({final.TrueKg:0.0} kg)");
                break;
            default:
                Check(type == "strength" && Math.Abs(final.TrueKg - person.Kg) <= 3, $"a strength goal keeps the weight within 3 kg ({final.TrueKg:0.0} kg)");
                break;
        }
        foreach (var group in logs.GroupBy(log => log.Exercise).Where(group => group.Count() >= 15))
        {
            var exercise = ExerciseCatalog.All.First(item => WorkoutRecents.Matches(group.First(), item.Name));
            // Lifts take turns in blocks, so the last session can be weeks before the end: the estimate is read right after it.
            var end = group.Last().When.AddDays(1);
            var tracked = LiftProgression.Estimate(group, end)!.Value;
            var real = strength[exercise.Id].Max;
            Check(Math.Abs(tracked - real) / real <= 0.15, $"the {exercise.Name} estimate {tracked:0.0} kg tracks the true max {real:0.0} kg");
            var first = group.First().Working.Max(set => set.Kg);
            var latest = group.Last().Working.Max(set => set.Kg);
            Check(latest >= first - 1e-9, $"{exercise.Name} never ends lighter than it started ({first} to {latest} kg)");
            // Up 10 percent, or to the heaviest weight the person owns. A machine 5 kg a step can keep its weight while the reps climb:
            // 20 kg that failed on the first day is 20 kg for six reps at the end.
            var heaviest = context.LadderFor(exercise).Weights[^1];
            if (person.Ceiling >= 1.35 && exercise.Compound)
                Check(latest >= Math.Min(first * 1.1, heaviest) - 1e-9 || LiftProgression.SessionMax(group.Last()) >= LiftProgression.SessionMax(group.First()) * 1.1,
                    $"a beginner's {exercise.Name} climbs at least 10 percent, in weight or in reps, or to the heaviest weight ({first} to {latest} kg of {heaviest})");
        }
        return checks;
    }

    static string Sets(LiftLog log) => string.Join(", ", log.Working.Select(set => $"{set.Kg.ToString(CultureInfo.InvariantCulture)}x{set.Reps} @{set.Rir}"));

    static DateTimeOffset Moment(DateOnly date, int hour) => new(date.ToDateTime(new TimeOnly(hour, 0)), TimeSpan.Zero);
}
