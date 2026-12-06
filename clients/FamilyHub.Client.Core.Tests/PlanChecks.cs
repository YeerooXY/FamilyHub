using FamilyHub.Client.Core;

internal static class PlanChecks
{
    public static int Run()
    {
        var checks = 0;
        void Check(bool value, string message) { if (!value) throw new Exception(message); checks++; }
        var available = MuscleGroups.All.ToDictionary(group => group, group => (IReadOnlyList<string>)ExerciseCatalog.In(group).Select(e => e.Id).ToList());
        var max = new Dictionary<string, double> { ["bench-press"] = 80, ["squat"] = 100 };
        var monday = new DateOnly(2026, 12, 7);

        Check(PlanEngine.MondayOf(new DateOnly(2026, 12, 6)) == new DateOnly(2026, 11, 30) && PlanEngine.MondayOf(monday) == monday, "A week starts on Monday");
        foreach (var count in new[] { 1, 2, 3, 4, 5, 6 })
        {
            var days = Enumerable.Range(0, count).Select(i => i * 7 / count).ToList();
            var week = PlanEngine.Build(monday, days, available, "bulk", max);
            Check(week.Days.Count == 7, count + " lift days give seven days");
            Check(week.Days.Count(day => day.Type != DayType.Rest) == count, count + " lift days give " + count + " training days");
            Check(week.Days.All(day => day.Items.Select(item => item.Exercise).Distinct().Count() == day.Items.Count), "A day never repeats an exercise");
            Check(week.Days.All(day => day.Items.All(item => item.Sets >= 1 && item.RestSeconds >= 15)), "Every item has sets and rest");
        }

        // Only exercises the lifter can do appear.
        var limited = new Dictionary<string, IReadOnlyList<string>> { ["chest"] = ["push-up"], ["legs"] = ["squat"] };
        var small = PlanEngine.Build(monday, [0, 2, 4], limited, "bulk", max);
        Check(small.Days.SelectMany(day => day.Items).All(item => item.Exercise is "push-up" or "squat"), "The plan keeps to the available exercises");
        Check(PlanEngine.Build(monday, [1], new Dictionary<string, IReadOnlyList<string>> { ["core"] = ["plank"] }, "bulk", max).Days.Single(day => day.Day == 1).Items.Single().Exercise == "plank",
            "A single group still makes a day");

        // Rotation: types change across weeks, and a max check comes every fourth week on the first lift day.
        var types = Enumerable.Range(0, 8).Select(w => PlanEngine.Build(monday.AddDays(7 * w), [0, 2, 4], available, "bulk", max)).ToList();
        Check(types.Select(w => w.Days.Where(d => d.Type != DayType.Rest).Select(d => d.Type).ToArray()).Distinct(new SequenceComparer()).Count() >= 3, "Day types vary from week to week");
        Check(types.Count(w => w.Days[0].Type == DayType.Max) == 2, "A max check comes every fourth week");
        Check(types.Where(w => w.Days[0].Type == DayType.Max).All(w => w.Days[0].Items.Count <= 3 && w.Days[0].Items.All(i => i.Sets == 1 && i.Reps == 1)), "A max day is a few single reps");
        Check(types.Select(w => string.Join(",", w.Days.SelectMany(d => d.Items).Select(i => i.Exercise))).Distinct().Count() >= 4, "Exercises rotate across weeks");

        // Weights follow the estimated max; unknown lifts start at 0 so the lifter finds a weight; bodyweight lifts carry none.
        var week0 = PlanEngine.Build(monday, [0, 2, 4], available, "bulk", max);
        Check(week0.Days.SelectMany(d => d.Items).Where(i => i.Exercise == "bench-press").All(i => i.Kg > 0 && i.Kg < 80), "Bench weight sits below the max");
        Check(week0.Days.SelectMany(d => d.Items).Where(i => i.Exercise == "push-up").All(i => i.Kg == 0), "Push-ups carry no weight");
        Check(PlanEngine.Minutes(new PlanDay(0, DayType.Hypertrophy, [new("squat", 4, 8, 60, 120)])) == 9, "Minutes add working time and rest");

        // Energy and goal clock.
        Check(Nutrition.Age(new DateOnly(1990, 12, 7), new DateOnly(2026, 12, 6)) == 35 && Nutrition.Age(new DateOnly(1990, 12, 6), new DateOnly(2026, 12, 6)) == 36, "Age counts whole years");
        Check(Math.Abs(Nutrition.RestingKcal("male", 80, 180, 30) - 1780) < 1, "Resting energy for a 30-year-old man is 1780");
        var maintenance = Nutrition.MaintenanceKcal("female", 80, 168, 35, 3);
        Check(Nutrition.DailyKcal("lose", maintenance, 80, 76, 60) == (int)Math.Round((maintenance - 513.3) / 10) * 10, "A 4 kg loss over 60 days takes about 513 kcal a day off");
        Check(Nutrition.DailyKcal("lose", maintenance, 80, 60, 30) == (int)Math.Round((maintenance - 750) / 10) * 10, "The deficit is limited to 750");
        Check(Nutrition.DailyKcal("bulk", maintenance, 80, null, 90) > maintenance, "A bulk adds calories");
        Check(GoalClock.WeighInDue(null, monday) && !GoalClock.WeighInDue(monday, monday.AddDays(2)) && GoalClock.WeighInDue(monday, monday.AddDays(3)), "A weigh-in is due every third day");
        Check(GoalClock.DaysLeft(monday.AddDays(10), monday) == 10 && GoalClock.DaysLeft(monday, monday.AddDays(5)) == 0 && GoalClock.Over(monday, monday.AddDays(1)) && !GoalClock.Over(monday, monday), "The goal clock counts days left");
        // Treadmill programs.
        var walk = TreadmillPrograms.Default;
        Check(walk.Blocks.Count == 1 && walk.Blocks[0] == new CardioBlock(300, 5, 0), "The default program is 5 km/h for 5 minutes");
        var warmed = TreadmillPrograms.WithWarmup(walk);
        Check(warmed.Blocks.Count == 2 && warmed.Blocks[0] == new CardioBlock(30, 3.0, 0) && warmed.Blocks[1] == walk.Blocks[0], "A run starts with a 30 second warm-up");
        Check(TreadmillPrograms.WithWarmup(new CardioProgram("slow", [new CardioBlock(120, 2.5)])).Blocks[0].SpeedKmh == 2.5, "The warm-up is never faster than the first block");
        var hard = TreadmillPrograms.Step(walk, 1);
        Check(hard.Blocks[0].SpeedKmh == 5.2 && hard.Blocks[0].InclinePercent == 0.5, "Harder adds a small speed and incline step");
        Check(TreadmillPrograms.Step(hard, -1).Blocks[0] == walk.Blocks[0], "Easier undoes harder");
        Check(TreadmillPrograms.Step(new CardioProgram("x", [new CardioBlock(60, 25, 15)]), 1).Blocks[0] == new CardioBlock(60, 25, 15), "Difficulty stays inside the treadmill limits");
        Check(TreadmillPrograms.Step(new CardioProgram("x", [new CardioBlock(60, 0.5, 0)]), -1).Blocks[0].SpeedKmh == 0.5, "Easier stops at the lowest speed");
        Check(TreadmillPrograms.NameFor(walk) == "Walk 5 km/h, 5 min" && TreadmillPrograms.NameFor(new CardioProgram("", [new CardioBlock(900, 9), new CardioBlock(600, 5)])) == "Run intervals 9 km/h, 25 min", "Names describe the program");
        var preset = TreadmillPrograms.Preset("lose", 80, 10000);
        Check(preset.Blocks.Count == 6 && preset.Name.Length > 0, "A weight-loss preset is a full interval session");
        Check(TreadmillPrograms.Preset("lose", 80, 80).Blocks.Count < 6, "The preset shrinks to fit the calorie budget");
        Check(TreadmillPrograms.Preset("bulk", 80, 10000).Blocks.Count == 1, "A bulk preset is one easy walk");
        return checks;
    }

    private sealed class SequenceComparer : IEqualityComparer<DayType[]>
    {
        public bool Equals(DayType[]? a, DayType[]? b) => a!.SequenceEqual(b!);
        public int GetHashCode(DayType[] value) => value.Aggregate(17, (hash, item) => hash * 31 + (int)item);
    }
}
