using FamilyHub.Client.Core;


/// <summary>Plans at the edges, found by simulating hundreds of random people on 22 Dec 2026: nearly no equipment, light dumbbells, far apart weights, a cut's pace and older hearts.</summary>
internal static class PlanLimitChecks
{
    public static int Run()
    {
        var checks = 0;
        void Check(bool condition, string message) { checks++; if (!condition) throw new InvalidOperationException(message); }
        var monday = new DateOnly(2026, 1, 5).AddDays(7 * 52);
        Dictionary<string, IReadOnlyList<string>> Everything(IReadOnlyCollection<string> own) => MuscleGroups.All
            .Select(group => (group, ids: (IReadOnlyList<string>)ExerciseCatalog.Available(group, own).Select(exercise => exercise.Id).ToList()))
            .Where(item => item.ids.Count > 0).ToDictionary(item => item.group, item => item.ids);
        Dictionary<string, int> Answers(int level) => new() { ["push"] = level, ["pull"] = Math.Min(level, 4), ["squat"] = Math.Min(level, 4), ["plank"] = Math.Min(level, 4) };
        Dictionary<string, double> Maxes(double kg, string sex, Dictionary<string, int> answers) => ExerciseCatalog.All.Where(exercise => exercise.Weighted)
            .ToDictionary(exercise => exercise.Id, exercise => LiftEstimates.StartingMax(exercise, kg, sex, answers)!.Value);

        // A push day without equipment was one push-up exercise, four minutes in all.
        foreach (var level in new[] { 0, 2, 4 })
            foreach (var days in new int[][] { [0, 3], [0, 2, 4], [0, 1, 3, 4], [0, 1, 2, 3, 4] })
                for (var week = 0; week < 8; week++)
                    foreach (var day in PlanEngine.Build(monday.AddDays(7 * week), days, Everything([]), "bulk", Maxes(75, "male", Answers(level)), context: new PlanContext([], Strength: Answers(level), Age: 30)).Days
                        .Where(day => day.Type is not (DayType.Rest or DayType.Max)))
                    {
                        Check(day.Items.Count >= PlanEngine.FewestItems && PlanEngine.Minutes(day) >= 12, $"Level {level}, {days.Length} days without equipment: day {day.Day} has {day.Items.Count} exercises");
                        Check(day.Items.Select(item => item.Exercise).Distinct().Count() == day.Items.Count, "A filled day repeats no exercise");
                    }

        // Light dumbbells asked a strong lifter for sets of 160 hip thrusts.
        foreach (var top in new[] { 5, 10, 15 })
            foreach (var level in new[] { 1, 3, 5 })
            {
                var kit = new KitInventory(20, new Dictionary<double, int>(), Enumerable.Range(1, top).ToDictionary(kg => (double)kg, _ => 2));
                string[] own = ["dumbbell", "bench"];
                for (var week = 0; week < 8; week++)
                    foreach (var item in PlanEngine.Build(monday.AddDays(7 * week), [0, 2, 4], Everything(own), "strength", Maxes(85, "male", Answers(level)), context: new PlanContext(own, Strength: Answers(level), Kit: kit, Age: 30)).Days.SelectMany(day => day.Items))
                        Check(ExerciseCatalog.Find(item.Exercise)!.Hold || item.Reps <= WeightLadder.MostReps, $"Dumbbells to {top} kg: {item.Exercise} asks for {item.Reps} reps");
            }
        var ladder = KitInventory.Exact([32, 40]);
        Check(ladder.Pick(36, 1, 0).Kg == 32 && ladder.Pick(41, 1, 0).Kg == 40, "A single is never planned over the estimated max");

        // Feeling strong: the next kettlebell can be half as heavy again.
        WeightLadder? Bells(Exercise _) => KitInventory.Exact([8, 12, 16]);
        WeightLadder? Plates(Exercise _) => KitInventory.Exact([40, 42.5, 45]);
        var day0 = new PlanDay(0, DayType.Hypertrophy, [new("kettlebell-press", 3, 8, 8, 60)]);
        var strong = PlanEdits.Strong(day0, true, Bells);
        Check(strong.Items[0] is { Kg: 8, Reps: 10 } && PlanEdits.Strong(strong, false, Bells).Items[0] is { Kg: 8, Reps: 8 }, "A far heavier next weight becomes two more reps, and back");
        var top0 = PlanEdits.Strong(day0 with { Items = [new("kettlebell-press", 3, 8, 16, 60)] }, true, Bells);
        Check(top0.Items[0] is { Kg: 16, Reps: 10 }, "The heaviest weight owned gets two more reps");
        Check(PlanEdits.Strong(day0 with { Items = [new("bench-press", 4, 8, 40, 120)] }, true, Plates).Items[0] is { Kg: 42.5, Reps: 8 }, "A near weight still goes up");
        var weak = PlanEdits.Shown(new PlanDay(0, DayType.Max, [new("bench-press", 1, 1, 45, 300)]) { Light = true }, _ => KitInventory.Exact([20, 30, 45]));
        Check(weak.Items[0].Kg == 30, "A light max check uses a weight the lifter has");

        // A shared workout whose swap is itself too heavy here kept that exercise twice.
        string[] gym = ["barbell", "bench", "dumbbell", "kettlebell", "rack", "plates", "pullup-bar", "cable"];
        for (var level = 0; level < 5; level++)
            foreach (var kg in new[] { 45.0, 60, 90 })
            {
                var answers = Answers(level);
                var all = ExerciseCatalog.All.Select(exercise => exercise.Id).ToList();
                var choices = new FitnessSetupChoices([0], Everything(gym), [], gym, null, answers);
                for (var at = 0; at < all.Count; at += 6)
                {
                    var day = FamilyWorkoutDay.ForLifter(0, DayType.Hypertrophy, all.Skip(at).Take(12), choices, Maxes(kg, "female", answers), choices.Context, true);
                    Check(day.Items.Select(item => item.Exercise).Distinct().Count() == day.Items.Count, "A workout fitted to somebody else repeats no exercise");
                }
            }

        // Eating what the target says reaches the suggested weight in the suggested time.
        Check(GoalAdvice.SuggestedWeeks("cut", 80, 76.8) == 9 && GoalAdvice.TooFast("cut", 80, 76.8, 6) && !GoalAdvice.TooFast("lose", 80, 76.8, 6), "A cut takes off 400 kcal a day, so 3.2 kg takes 9 weeks");
        foreach (var kg in new[] { 60.0, 80, 110 })
            foreach (var type in new[] { "cut", "lose", "bulk" })
            {
                var target = GoalAdvice.DefaultTarget(type, kg, 175);
                var days = GoalAdvice.SuggestedWeeks(type, kg, target) * 7;
                if (Math.Abs(kg - target) < 0.5) continue;
                var now = kg;
                for (var day = 0; day < days; day++)
                {
                    var person = new Athlete(monday.AddDays(day), new(monday.AddYears(-30), "male", 175), new(type, monday, monday.AddDays(days), kg, target), new(now, WeightSource.WeighIn, monday), [0, 2, 4]);
                    now += (Nutrition.Target(person)!.Kcal - Nutrition.MaintenanceKcal("male", now, 175, 30, 3)) / Nutrition.KcalPerKg;
                }
                Check((kg - now) / (kg - target) > 0.9, $"{type} from {kg} kg reaches {now:0.0} of {target:0.0} kg");
            }

        // Two or three workouts with rest between them train the whole body each time; next to each other they split it.
        string[] full = ["barbell", "rack", "bench", "dumbbell", "cable", "legpress", "plates", "pullup-bar", "machine"];
        var three = Answers(3);
        foreach (var own in new[] { full, ["dumbbell", "bench"], [] })
            foreach (var goal in new[] { "strength", "bulk", "cut", "lose", "maintain" })
                foreach (var days in new int[][] { [0, 3], [1, 5], [0, 2, 4], [1, 3, 5] })
                    for (var week = 0; week < 12; week++)
                    {
                        var plan = PlanEngine.Build(monday.AddDays(7 * week), days, Everything(own), goal, Maxes(80, "male", three), context: new PlanContext(own, Strength: three, Age: 30));
                        if (plan.Days.Any(day => day.Type == DayType.Max)) continue;
                        var trained = plan.Days.Where(day => day.Type != DayType.Rest).Select(day => day.Items.Select(item => ExerciseCatalog.Find(item.Exercise)!).ToList()).ToList();
                        foreach (var group in new[] { "chest", "back", "legs" })
                            Check(trained.All(day => day.Any(exercise => exercise.Group == group)), $"{goal}, {days.Length} full-body days: every day trains the {group}");
                        Check(trained.Any(day => day.Any(exercise => exercise.Category == "row")), $"{goal}, {days.Length} full-body days: the back rows every week");
                        Check(own.Length < 5 || trained.Any(day => day.Any(exercise => exercise.Category == "vertical")), $"{goal}, {days.Length} full-body days: the back pulls from above every week");
                        Check(trained.All(day => day.Count <= 9 && day.Count(exercise => exercise.Category == "hinge") <= 1), $"{goal}: a full-body day has one deadlift at most");
                        Check(plan.Days.Where(day => day.Type != DayType.Rest).All(day => PlanEngine.Minutes(day) <= PlanEngine.LongestMinutes), $"{goal}, {days.Length} full-body days fit the longest day");
                    }
        Check(PlanEngine.Split([0, 1, 2])[2].SequenceEqual(["legs", "core"]) && PlanEngine.Split([0, 6]).All(day => !(day.Contains("chest") && day.Contains("legs"))), "Workouts on neighbouring days split the body, also from Sunday to Monday");
        var starred = PlanEngine.Build(monday, [0, 3], Everything(full), "bulk", Maxes(80, "male", three), context: new PlanContext(full, Strength: three, Age: 30, Favourites: ["deadlift"]));
        Check(starred.Days.Any(day => day.Items.Any(item => item.Exercise == "deadlift")), "A starred deadlift stays in a two-day plan");

        // The last session was with 9 kg dumbbells; this place has only even weights.
        var visited = new PlanContext(["dumbbell"], Kit: new KitInventory(20, new Dictionary<double, int>(), new Dictionary<double, int> { [6] = 2, [8] = 2, [10] = 2 }), Age: 30);
        var at9 = new DateTimeOffset(monday.ToDateTime(new TimeOnly(18, 0)));
        var log9 = new LiftLog(at9, "Dumbbell row", [new(9, 8, 0, false), new(9, 8, 0, false)]);
        var moved = LiftProgression.Refresh(new PlanWeek(monday, [new(2, DayType.Hypertrophy, [new("dumbbell-row", 3, 8, 8, 90)])]), 2, [log9], visited, at9.AddDays(2));
        Check(moved.Days[0].Items[0].Kg == 8, "A weight from another gym becomes one this gym has");

        // The suggested walk never expects 90 percent of the maximum heart rate.
        var bench = new PlanDay(0, DayType.Hypertrophy, [new("bench-press", 3, 8, 20, 60)]);
        foreach (var sex in new[] { "female", "male", "other" })
            for (var age = 14; age <= 80; age += 3)
                foreach (var kg in new[] { 50.0, 75, 110 })
                    foreach (var goal in new[] { "lose", "cut", "maintain", "bulk" })
                        for (var level = 0; level < 4; level++)
                        {
                            var person = new Athlete(monday, new(monday.AddYears(-age).AddDays(-5), sex, 170), new(goal, monday, monday.AddDays(90), kg, null), new(kg, WeightSource.WeighIn, monday), [0]);
                            if (CardioAdvice.Suggest(person, level, bench, []) is { } walk)
                                Check(walk.Blocks.All(block => CardioEffort.HeartRate(block, age, sex) < CardioEffort.HighBpm(age)), $"{walk.Name} is too hard at {age} ({sex}, {goal})");
                        }
        return checks;
    }
}
