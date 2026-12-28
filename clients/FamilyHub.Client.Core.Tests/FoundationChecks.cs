using System.Text.Json;
using FamilyHub.Client.Core;

/// <summary>
/// Hand-calculated boundary cases for the fitness foundations: the body weight trend, the calorie target's safety rules, BMI goal
/// advice, proportional weight steps and the age rule for max checks. Each expected number is worked out in the comment beside it.
/// </summary>
internal static class FoundationChecks
{
    public static int Run()
    {
        var checks = 0;
        void Check(bool value, string message) { if (!value) throw new Exception("Fitness foundations: " + message); checks++; }
        var today = new DateOnly(2026, 12, 14);
        WeighIn W(int daysAgo, double kg, int hour = 8) => new(new DateTimeOffset(today.AddDays(-daysAgo).ToDateTime(new TimeOnly(hour, 0))), kg);
        WeightEstimate? Trend(params WeighIn[] readings) => Athlete.WeightOn(readings, today, when => DateOnly.FromDateTime(when.LocalDateTime));

        // Body weight: setup answer, one weigh-in, then the median of daily medians over 14 days once 3 days have one.
        var goal = new FitnessGoal("lose", today.AddDays(-30), today.AddDays(60), 80, 76);
        Check(new FitnessState { Target = goal }.AthleteOn(today).Weight == new WeightEstimate(80, WeightSource.Setup, goal.Start), "without weigh-ins the setup weight is used and says so");
        Check(Trend(W(2, 79)) == new WeightEstimate(79, WeightSource.WeighIn, today.AddDays(-2)), "one weigh-in is used as it is");
        // Days 0, 3 and 6: 80.0, 81.6 (a heavy morning), 79.8. Sorted 79.8, 80.0, 81.6: median 80.0.
        Check(Trend(W(0, 80.0), W(3, 81.6), W(6, 79.8)) == new WeightEstimate(80.0, WeightSource.Trend, today, 3), "three days give the median, so one heavy morning does not count");
        // Two readings on one day count once (median 81.0); with 79.0 and 79.4 on other days the median of 81.0, 79.0, 79.4 is 79.4.
        Check(Trend(W(0, 80.0, 7), W(0, 82.0, 21), W(4, 79.0), W(8, 79.4))?.Kg == 79.4, "a day with two weigh-ins counts as one day");
        Check(Trend(W(0, 80.0), W(3, 81.6), W(6, 79.8), W(-1, 60))?.Kg == 80.0, "a weigh-in dated tomorrow is ignored");
        Check(Trend(W(20, 90), W(25, 90), W(30, 90), W(1, 85)) is { Kg: 85, Source: WeightSource.WeighIn }, "weigh-ins older than 14 days leave the trend; the newest stands alone");
        Check(Trend(W(0, 80), W(7, 81), W(14, 82))?.Source == WeightSource.WeighIn && Trend(W(0, 80), W(7, 81), W(13, 82))?.Source == WeightSource.Trend, "the window is the last 14 days, today included");
        Check(Trend(W(0, 83), W(2, 80.1), W(4, 79.8), W(6, 80.2), W(8, 80))?.Kg == 80.1, "a heavy morning of 83 kg leaves the trend at 80.1");
        Check(Trend() is null && Trend(W(0, double.NaN)) is null, "no usable weigh-in gives no weight");

        // The state keeps every weigh-in, and a new one on this device changes the snapshot at once.
        var entries = new[] { (3, 81.0), (1, 80.4), (6, 80.8) }.Select((pair, at) =>
            new FitnessEntry("w" + at, "weighin", W(pair.Item1, pair.Item2).When.ToUnixTimeSeconds(), JsonDocument.Parse($"{{\"kg\":{pair.Item2.ToString(System.Globalization.CultureInfo.InvariantCulture)}}}").RootElement)).ToList();
        var state = FitnessState.From(entries);
        state.Target = goal;
        Check(state.WeighIns.Select(item => item.Kg).SequenceEqual([80.8, 81.0, 80.4]) && state.LastKg == 80.4 && state.LastWeighIn == today.AddDays(-1), "weigh-ins load oldest first; the newest is the last weigh-in");
        Check(state.AthleteOn(today).Weight is { Kg: 80.8, Source: WeightSource.Trend }, "three weigh-in days make a trend (80.4, 80.8, 81.0: 80.8)");
        state.AddWeighIn(79.0, W(0, 79).When);
        Check(state.AthleteOn(today).Weight is { Kg: 80.6, Days: 4 } && state.LastKg == 79.0, "a weigh-in saved on this device updates the trend (79.0, 80.4, 80.8, 81.0: 80.6)");

        // Calorie targets. Each maintenance is Mifflin-St Jeor times 1.4 (1 or 2 lift days) or 1.55 (3 or 4).
        Athlete Person(string sex, double kg, double cm, int age, string type, double? target, int daysLeft, int liftDays = 3, int startedDaysAgo = 30) =>
            new(today, new FitnessProfile(today.AddYears(-age).AddDays(-1), sex, cm), new FitnessGoal(type, today.AddDays(-startedDaysAgo), today.AddDays(daysLeft), kg, target),
                new WeightEstimate(kg, WeightSource.Trend, today), Enumerable.Range(0, liftDays).ToList());
        // Girl, 15, 55 kg, 160 cm: (550 + 1000 - 75 - 161) x 1.55 = 2036.7, kept at maintenance.
        Check(Nutrition.Target(Person("female", 55, 160, 15, "lose", 50, 60)) == new EnergyTarget(2040, 2040, EnergyReason.Minor), "under 18 gets no deficit");
        Check(Nutrition.Target(Person("male", 55, 180, 30, "lose", 52, 60))?.Reason == EnergyReason.Underweight, "under BMI 18.5 (55 kg at 180 cm is 17.0) gets no deficit");
        Check(Nutrition.Target(Person("male", 75.9, 180, 30, "lose", 76, 60))?.Reason == EnergyReason.Reached, "a reached target keeps the weight");
        Check(Nutrition.Target(Person("male", 80, 180, 30, "lose", 76, 0))?.Reason == EnergyReason.Ended, "an ended goal keeps the weight");
        // Man, 30, 90 kg, 180 cm: (900 + 1125 - 150 + 5) x 1.55 = 2914; 5 kg in 70 days is 550 a day; 2364 rounds to 2360.
        Check(Nutrition.Target(Person("male", 90, 180, 30, "lose", 85, 70)) == new EnergyTarget(2360, 2910, EnergyReason.Goal), "a plain loss takes the deficit for the weight and days left");
        // Woman, 28, 60 kg, 165 cm: 1330.25 x 1.55 = 2061.9. 5 kg in 28 days wants 1375 a day; 750 at most, 1 percent a week is 660.
        Check(Nutrition.Target(Person("female", 60, 165, 28, "lose", 55, 28)) == new EnergyTarget(1400, 2060, EnergyReason.Pace), "1 percent a week caps the deficit at 660 and says so");
        // Woman, 60, 50 kg, 150 cm, one lift day: 976.5 x 1.4 = 1367.1; a cut's 400 would give 967, so the target stops at 1200.
        Check(Nutrition.Target(Person("female", 50, 150, 60, "cut", 48, 60, liftDays: 1)) == new EnergyTarget(1200, 1370, EnergyReason.Floor), "the target never goes under 1200 kcal for women");
        // Woman, 70, 40 kg, 145 cm (BMI 19.0): 795.25 x 1.4 = 1113.4 is under the floor itself, so the target is maintenance, never above it.
        Check(Nutrition.Target(Person("female", 40, 145, 70, "cut", 38, 60, liftDays: 1)) == new EnergyTarget(1110, 1110, EnergyReason.Floor), "the floor never raises the target above maintenance");
        Check(Nutrition.Floor("male") == 1500 && Nutrition.Floor("female") == 1200 && Nutrition.Floor("other") == 1350, "floors: 1500 men, 1200 women, the midpoint for other");
        Check(Nutrition.Target(Person("male", 70, 178, 35, "bulk", 74, 120)) is { } bulk && bulk.Kcal == bulk.MaintenanceKcal + 300, "a bulk adds 300");
        Check(Nutrition.Target(Person("male", 74, 178, 35, "bulk", 74, 120))?.Reason == EnergyReason.Reached
            && Nutrition.Target(Person("male", 72, 178, 35, "bulk", 74, 0))?.Reason == EnergyReason.Ended, "a bulk stops adding at its target and its end date");
        Check(Nutrition.Target(new Athlete(today, null, goal, new WeightEstimate(80, WeightSource.Trend, today), [])) is null
            && Nutrition.Target(Person("male", 80, 180, 30, "lose", 76, 60) with { Weight = null }) is null, "no target without a profile or a weight");

        // BMI advice (80 kg at 180 cm is 24.7; 60 kg is 18.52, just inside the healthy range; 58 kg is 17.9).
        Check(Math.Abs(GoalAdvice.Bmi(80, 180) - 24.69) < 0.01 && GoalAdvice.Category(GoalAdvice.Bmi(60, 180)) == "healthy" && GoalAdvice.Category(GoalAdvice.Bmi(58, 180)) == "under", "BMI and its categories");
        Check(GoalAdvice.Offered("lose", GoalAdvice.Bmi(60, 180), 20) && !GoalAdvice.Offered("lose", GoalAdvice.Bmi(58, 180), 20) && !GoalAdvice.Offered("cut", 27, 17) && GoalAdvice.Offered("bulk", 17, 15), "losing is offered from BMI 18.5 and 18 years");
        Check(GoalAdvice.Suggested(31, 40).SequenceEqual(["lose"]) && GoalAdvice.Suggested(27, 40).SequenceEqual(["cut", "strength"]) && GoalAdvice.Suggested(22, 40).Count == 0
            && GoalAdvice.Suggested(17.9, 20).SequenceEqual(["bulk"]) && GoalAdvice.Suggested(27, 16).SequenceEqual(["strength"]), "suggestions follow the BMI range and leave out what is not offered");
        // 60 kg at 180 cm: BMI 22 is 71.3 kg, so the loss would be the 2 kg minimum, but BMI 18.5 is 59.94 kg: the target stays 60.0.
        Check(GoalAdvice.DefaultTarget("lose", 60, 180) == 60.0 && GoalAdvice.DefaultTarget("lose", 100, 166) == 90.0 && GoalAdvice.DefaultTarget("bulk", 58, 180) == 60.9, "default targets never start below BMI 18.5");
        // 100 to 70 kg: 750 kcal a day is 0.68 kg a week, under 1 percent the whole way: (100 - 70.05) / 0.682 = 43.9, so 44 weeks.
        Check(GoalAdvice.FewestWeeks("lose", 100, 70) == 44 && GoalAdvice.FewestWeeks("lose", 60, 55) == 9 && GoalAdvice.FewestWeeks("lose", 70, 72) == 0, "the fewest weeks follow both limits");
        Check(GoalAdvice.Check("lose", 100, 70, 166, 30) == TargetWarning.TooFast && GoalAdvice.Check("lose", 100, 70, 166, 44) == TargetWarning.None, "100 to 70 kg in 30 weeks is too fast");
        Check(GoalAdvice.TooFast("lose", 70, 52, 4) && GoalAdvice.Check("lose", 70, 52, 180, 4) == TargetWarning.UnderHealthy, "a target under BMI 18.5 can also be too fast; each has its own warning");
        Check(GoalAdvice.Check("lose", 70, 55, 180, 52) == TargetWarning.UnderHealthy && GoalAdvice.Check("bulk", 85, 90, 170, 20) == TargetWarning.BulkPastObese, "targets under BMI 18.5 or a bulk past 30 warn");
        Check(GoalAdvice.SuggestedWeeks("lose", 100, 90) == 15 && GoalAdvice.Check("lose", 100, 90, 166, GoalAdvice.SuggestedWeeks("lose", 100, 90)) == TargetWarning.None, "the suggested weeks never ask for more than the daily target allows");

        // Weight steps: 2.5 percent on big lifts, 5 percent on small ones, on the next loadable weight.
        IReadOnlyList<double> oneKilo = [100, 101, 102, 103, 104, 105], gapped = [5, 7.5, 10], small = [4, 5, 6, 7, 8];
        Check(LoadSteps.Up(60, null, 0.025) == 62.5 && LoadSteps.Up(200, null, 0.025) == 205 && LoadSteps.Up(27.5, null, 0.025) == 30, "a 60 kg lift steps 2.5 kg, a 200 kg lift 5 kg");
        Check(LoadSteps.Up(100, oneKilo, 0.025) == 103 && LoadSteps.Up(5, gapped, 0.05) == 7.5 && LoadSteps.Up(8, small, 0.05) == 8 && LoadSteps.Up(4.5, small, 0.05) == 5, "steps land on owned weights");
        Check(LoadSteps.Down(63, null) == 62.5 && LoadSteps.Down(6.5, small) == 6 && LoadSteps.Down(3, small) == 4 && LoadSteps.Nearest(7.5, small) == 7, "down and nearest stay on owned weights");
        // Lateral raise, 5 kg x 14 with 3-4 left: estimate 5 x (1 + 17.5 / 30) = 7.9. 7.5 kg needs 7.5 x 1.333 = 10 for 10 reps: no jump.
        var raise = new LiftEngine(TargetReps: 12, Weights: gapped, StepShare: LoadSteps.IsolationShare);
        Check(raise.Next(new(5, 14, 3)).WeightKg == 5 && new LiftEngine(TargetReps: 12).Next(new(5, 14, 3)).WeightKg == 5, "a strong 5 kg set never jumps to a 50 percent heavier dumbbell");
        // With 1 kg steps: 5 x 15 at 3-4 left estimates 8.08; 6 kg needs 8.0. The step is allowed.
        Check(new LiftEngine(TargetReps: 12, Weights: small, StepShare: LoadSteps.IsolationShare).Next(new(5, 15, 3)).WeightKg == 6, "a 1 kg step is taken when the estimate allows it");

        // "5+" only bounds the estimate: after 4 kg x 12 @5+ the second set tries 6 kg once; a miss there steps straight back.
        var probe = new WorkoutSession("Lateral raise", 4, null, DateTimeOffset.UnixEpoch, new LiftEngine(TargetReps: 12, MaxSets: 4, Weights: [2, 4, 6, 8], StepShare: LoadSteps.IsolationShare));
        while (probe.IsWarmup) probe.SkipWarmup();
        probe.Log(4, 12, 5);
        var tried = probe.Target!.WeightKg;
        probe.Log(6, 3, 0);
        var back = probe.Target!.WeightKg;
        probe.Log(4, 12, 5);
        Check(tried == 6 && back == 4 && probe.Target!.WeightKg == 4, $"one set tries the next dumbbell after an easy first set (tried {tried}, then {back}, then {probe.Target!.WeightKg})");

        // Between sessions: a lateral raise at 5 kg with 7.5 kg next adds a rep each time, up to 15; with 6 kg next it steps up.
        var start = new DateTimeOffset(2026, 12, 1, 18, 0, 0, TimeSpan.Zero);
        LiftLog Raise(double kg, int reps, int rir, int day = 0) => new(start.AddDays(day), "Lateral raise", [new(kg, reps, rir, false), new(kg, reps, rir, false), new(kg, reps, rir, false)]);
        LiftProgression.NextLoad? NextRaise(IReadOnlyList<double> weights, params LiftLog[] logs) =>
            LiftProgression.Next(logs, start.AddDays(10), 12, 2, kg => LoadSteps.Up(kg, weights, LoadSteps.IsolationShare), kg => LoadSteps.Down(kg, weights), (max, reps, rir) => new(5, reps));
        Check(NextRaise(gapped, Raise(5, 12, 3)) == new LiftProgression.NextLoad(5, 13), "a big jump waits: one more rep at the same weight");
        Check(NextRaise(gapped, Raise(5, 14, 3, -3), Raise(5, 15, 3)) == new LiftProgression.NextLoad(5, 15), "the reps stop at the target plus 3");
        Check(NextRaise(small, Raise(5, 15, 3)) == new LiftProgression.NextLoad(6, 12), "the next weight comes once the estimate allows 10 reps there");
        Check(NextRaise(gapped, Raise(5, 13, 0)) == new LiftProgression.NextLoad(5, 12), "a set at its limit repeats the weight at the normal reps");

        // Under 18: the fourth week's max check becomes a strength day.
        var fourth = new DateOnly(2026, 1, 26);
        var exercises = new Dictionary<string, IReadOnlyList<string>> { ["legs"] = ["squat"], ["chest"] = ["bench-press"], ["back"] = ["barbell-row"] };
        var maxes = new Dictionary<string, double> { ["squat"] = 100, ["bench-press"] = 80, ["barbell-row"] = 70 };
        Check(PlanEngine.Build(fourth, [0, 3], exercises, "strength", maxes).Days.Any(day => day.Items.Any(item => item.MaxCheck)), "adults get a max check in the fourth week");
        Check(PlanEngine.Build(fourth, [0, 3], exercises, "strength", maxes, maxChecks: false).Days.All(day => day.Items.All(item => !item.MaxCheck)), "under 18 there is no max check");
        var teen = new FitnessState { Person = new(today.AddYears(-15), "male", 170), Target = goal };
        Check(teen.AthleteOn(today) is { Minor: true, MaxChecks: false } && !new FitnessState { Person = new(today.AddYears(-18), "male", 170) }.AthleteOn(today).Minor, "18 is the first adult birthday");
        // A week saved while a max check was a whole day of singles becomes one tested lift with a normal workout behind it; the other days stay.
        var adult = new FitnessState
        {
            Person = new(today.AddYears(-30), "male", 180), Target = goal,
            Choices = new([0, 3], exercises, [])
        };
        var thursday = PlanEngine.Build(fourth, [0, 3], exercises, "strength", maxes).Days[3];
        adult.Week = new(fourth, [.. Enumerable.Range(0, 7).Select(day => day == 0 ? new PlanDay(0, DayType.Max, [new("bench-press", 1, 1, 80, 300)]) : day == 3 ? thursday : new PlanDay(day, DayType.Rest, []))]);
        var mended = MusclePlan.Current(adult, fourth, maxes, null);
        Check(mended.Days[0] is { Type: not DayType.Max, Items: [{ Exercise: "bench-press", MaxCheck: true }, _, ..] } && mended.Days[0].Items.Skip(1).All(item => item.Sets > 1) && mended.Days[3].Items.SequenceEqual(thursday.Items), "an old max day keeps its test and gets the rest of a workout");
        var easy = PlanEdits.Shown(mended.Days[0] with { Light = true }, _ => null);
        Check(easy.Items[0] is { Sets: 3, Reps: 5 } && easy.Items.Skip(1).Zip(mended.Days[0].Items.Skip(1)).All(pair => pair.First.Sets == pair.Second.Sets - 1), "under the weather the test becomes light sets");
        return checks;
    }
}
