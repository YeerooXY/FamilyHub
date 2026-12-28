using FamilyHub.Client.Core;

internal static class PlanChecks
{
    public static int Run()
    {
        var checks = 0;
        void Check(bool value, string message) { if (!value) throw new Exception(message); checks++; }
        // Missed workouts (12 Dec 2026): a rest day makes up the next one in order, one a day; a lift day stays itself.
        int[] liftDays = [0, 2, 4];
        Check(PlanEngine.TrainingDay(liftDays, 5, 0) == 0, "Saturday after a missed week must make up Monday");
        Check(PlanEngine.TrainingDay(liftDays, 6, 1) == 2, "Sunday after one make-up must make up Wednesday");
        Check(PlanEngine.TrainingDay(liftDays, 5, 3) == 5, "A week done in full keeps Saturday a rest day");
        Check(PlanEngine.TrainingDay(liftDays, 4, 0) == 4, "A lift day stays itself");
        Check(PlanEngine.TrainingDay(liftDays, 3, 1) == 2, "Thursday after Monday's session only makes up Wednesday");
        Check(PlanEngine.TrainingDay(liftDays, 1, 0) == 0, "Tuesday after a missed Monday makes up Monday");
        Check(PlanEngine.TrainingDay([], 3, 0) == 3, "No plan keeps the day");
        var saturday = new DateOnly(2026, 12, 12);
        DateTimeOffset At(int day, int hour) => new(new DateTime(2026, 12, day, hour, 0, 0, DateTimeKind.Local));
        Check(PlanEngine.SessionsBefore([At(7, 9), At(7, 18), At(9, 10), At(12, 8), At(5, 10)], saturday) == 2,
            "Sessions this week before today: one per day, today and last week not counted");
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
        var pressed = new PlanContext(["barbell", "rack", "bench", "dumbbell"], Strength: new Dictionary<string, int> { ["push"] = 3, ["pull"] = 2, ["squat"] = 3 }, Age: 30);
        var known = ExerciseCatalog.All.Where(e => e.Weighted).ToDictionary(e => e.Id, e => LiftEstimates.StartingMax(e, 80, "male", pressed.Strength)!.Value);
        types = Enumerable.Range(0, 8).Select(w => PlanEngine.Build(monday.AddDays(7 * w), [0, 2, 4], available, "bulk", known, context: pressed)).ToList();
        var tests = types.Where(w => w.Days.Any(d => d.Items.Any(i => i.MaxCheck))).ToList();
        Check(tests.Count == 2, "A max check comes every fourth week");
        Check(tests.All(w => w.Days.SelectMany(d => d.Items).Count(i => i.MaxCheck) == 1 && w.Days.Single(d => d.Items.Any(i => i.MaxCheck)) is var d && d.Type is DayType.Hypertrophy or DayType.Strength
            && d.Items[0].MaxCheck && ExerciseCatalog.Find(d.Items[0].Exercise)!.Group == "chest" && d.Items.Count >= 4 && d.Items.Skip(1).All(i => i.Sets >= 2 && i.Reps != 1)), "One lift is tested first and the rest of the workout is normal");
        Check(types.Select(w => string.Join(",", w.Days.SelectMany(d => d.Items).Select(i => i.Exercise))).Distinct().Count() >= 4, "Exercises rotate across weeks");

        // Weights follow the estimated max; unknown lifts start at 0 so the lifter finds a weight; bodyweight lifts carry none.
        var week0 = PlanEngine.Build(monday, [0, 2, 4], available, "bulk", max);
        Check(week0.Days.SelectMany(d => d.Items).Where(i => i.Exercise == "bench-press").All(i => i.Kg > 0 && i.Kg < 80), "Bench weight sits below the max");
        Check(week0.Days.SelectMany(d => d.Items).Where(i => i.Exercise == "push-up").All(i => i.Kg == 0), "Push-ups carry no weight");
        Check(PlanEngine.Minutes(new PlanDay(0, DayType.Hypertrophy, [new("squat", 4, 8, 60, 120)])) == 9, "Minutes add working time and rest");
        Check(PlanEngine.Minutes(new PlanDay(0, DayType.Hypertrophy, [new("squat", 4, 8, 60, 120), new("squat", 4, 8, 60, 120)])) == 20, "Minutes count the break between exercises");

        // Starting weights, energy and edits.
        var dbBench = ExerciseCatalog.Find("dumbbell-press")!;
        var benchMax = LiftEstimates.StartingMax(ExerciseCatalog.Find("bench-press")!, 80, "male", null);
        Check(benchMax is > 40 and < 80, "A starting bench max sits between half and all of body weight");
        Check(LiftEstimates.StartingMax(dbBench, 80, "male", null) < benchMax, "A dumbbell press starts lighter than the barbell press");
        Check(LiftEstimates.StartingMax(ExerciseCatalog.Find("push-up")!, 80, "male", null) is null, "Bodyweight exercises get no starting weight");
        Check(LiftEstimates.StartingMax(dbBench, 60, "female", null) < LiftEstimates.StartingMax(dbBench, 60, "male", null), "Starting weights follow sex");
        var item = new PlanItem("dumbbell-press", 4, 10, 20, 90);
        var kcal = LiftEstimates.Kcal(item, dbBench, 70);
        Check(kcal is > 15 and < 60, "Four sets of a press burn a few dozen kcal");
        Check(LiftEstimates.Kcal(item with { Sets = 5 }, dbBench, 70) > kcal, "More sets burn more");
        Exercise Lift(string id) => ExerciseCatalog.Find(id)!;
        Check(ExerciseRegions.Of(Lift("incline-press")) == "upper-chest" && ExerciseRegions.Of(Lift("dumbbell-press")) == "middle-chest"
            && ExerciseRegions.Of(Lift("dip")) == "lower-chest" && ExerciseRegions.Of(Lift("incline-push-up")) == "middle-chest", "Chest exercises fall in upper, middle and lower");
        Check(ExerciseRegions.Of(Lift("lateral-raise")) == "side-delts" && ExerciseRegions.Of(Lift("face-pull")) == "rear-delts" && ExerciseRegions.Of(Lift("overhead-press")) == "front-delts", "Shoulder work has three heads");
        var chestDay = new PlanDay(0, DayType.Hypertrophy, [new("dumbbell-press", 4, 8, 20, 120), new("floor-press", 4, 8, 20, 120)]);
        var chestOptions = new Dictionary<string, IReadOnlyList<string>> { ["chest"] = ["dumbbell-press", "floor-press", "incline-press", "chest-fly"] };
        var swaps = PlanEngine.Alternatives(chestDay, 1, chestOptions);
        Check(swaps.All(exercise => exercise.Id is not ("dumbbell-press" or "floor-press")), "A swap never offers an exercise the day has");
        Check(swaps.Count > 4, "A swap lists the whole muscle group");
        var regionOrder = swaps.Select(exercise => ExerciseRegions.Of(exercise) == "middle-chest" ? 0 : 1).ToList();
        Check(regionOrder.SequenceEqual(regionOrder.Order()) && swaps[0].Id == "chest-fly", "A swap offers the same region first, the lifter's own picks before the rest");
        Check(swaps.All(exercise => !exercise.Required.Contains("machine")), "A swap leaves out weight machines the lifter did not tick");
        var everything = ExerciseCatalog.All.SelectMany(exercise => exercise.Required).Distinct().ToList();
        var unpicked = PlanEngine.Alternatives(chestDay, 1, chestOptions, new PlanContext(everything)).Last(exercise => ExerciseRegions.Of(exercise) == "middle-chest");
        var starred = PlanEngine.Alternatives(chestDay, 1, chestOptions, new PlanContext(everything, Favourites: [unpicked.Id]));
        Check(starred.Count > 0 && starred[0].Id == unpicked.Id, "A starred exercise comes first in its region, before the setup picks");
        LiftLog Log(string name, int reps) => new(DateTimeOffset.Now, name, [new LoggedSet(0, reps, 2, false)]);
        FitnessEntry Logged(LiftLog log) => new(PendingFitness.NewId(), "lift", 0, System.Text.Json.JsonDocument.Parse(FitnessRecords.Lift(log).DataJson).RootElement);
        var pushUp = ExerciseCatalog.Find("push-up")!;
        var nextPush = ExerciseCatalog.All.Where(exercise => exercise.Chain == "push" && exercise.Rank > pushUp.Rank).Min(exercise => exercise.Rank);
        Check(StrengthProgress.Earned([Logged(Log(pushUp.Name, 10))]).GetValueOrDefault("push") == pushUp.Rank, "Logging a variant earns its level");
        Check(StrengthProgress.Earned([Logged(Log(pushUp.Name, 15))]).GetValueOrDefault("push") == nextPush, "Fifteen reps earn the next variant");
        var answeredHigh = new PlanContext([], Strength: new Dictionary<string, int> { ["push"] = 5 }, Earned: new Dictionary<string, int> { ["push"] = 1 });
        Check(answeredHigh.Level("push") == 5 && new PlanContext([], Earned: new Dictionary<string, int> { ["push"] = 6 }).Level("push") == 6, "The plan uses the higher of the answer and the earned level");
        Check(HeartRateMath.Bpm([0x00, 72]) == 72 && HeartRateMath.Bpm([0x01, 0x8C, 0x00]) == 140, "Heart rate reads one byte, or two when the first flag is set");
        Check(HeartRateMath.Bpm([0x00]) is null && HeartRateMath.Bpm([0x01, 0x8C]) is null && HeartRateMath.Bpm([0x00, 0]) is null, "A short or empty heart rate message is ignored");
        Check(HeartRateMath.Battery([85]) == 85 && HeartRateMath.Battery([200]) is null, "Battery levels are percents");
        Check(HeartRateMath.KindOf("Forerunner 265") == "watch" && HeartRateMath.KindOf("Polar H10 8A1B2C") == "strap", "A watch is told apart from a strap by its name");
        var favouriteSetup = new FitnessSetupChoices([0], new Dictionary<string, IReadOnlyList<string>> { ["chest"] = ["bench-press"] }, [], [], Favourites: ["bench-press"]);
        Check(FitnessState.From([new FitnessEntry("s", "setup", 0, System.Text.Json.JsonDocument.Parse(FitnessSetupEntries.Setup(favouriteSetup, DateTimeOffset.Now).DataJson).RootElement)]).Choices?.Favourites?.SequenceEqual(["bench-press"]) == true,
            "Favourites survive saving and reading the setup");
        Check(PlanEngine.Extra(chestDay, chestOptions, new Dictionary<string, double>()) is { } more && ExerciseRegions.Of(Lift(more.Exercise)) != "middle-chest",
            "An extra exercise works a region the day misses");
        CardioBlock Stretch(double kmh, double incline) => new(300, kmh, incline);
        Check(CardioEffort.Zone(Stretch(3, 0)) == "easy" && CardioEffort.Zone(Stretch(6, 0)) == "moderate", "A slow walk is easy and a brisk walk moderate");
        Check(CardioEffort.Zone(Stretch(6, 15)) == "max" && CardioEffort.Zone(Stretch(10, 0)) == "max", "A steep walk counts as hard as a run");
        Check(CardioEffort.Zone(Stretch(5, 0), 30, "male") == "easy" && CardioEffort.Zone(Stretch(8, 0), 30, "male") == "hard"
            && CardioEffort.Zone(Stretch(12, 0), 30, "male") == "max", "Personal effort: a 5 km/h walk is easy, an 8 km/h jog hard and 12 km/h max for a 30 year old man");
        Check(CardioEffort.Zone(Stretch(6, 2), 65, "female") == "hard" && CardioEffort.Zone(Stretch(6, 2), 30, "male") == "easy",
            "The same brisk uphill walk is hard for a 65 year old woman and easy for a 30 year old man");
        Check(CardioEffort.HeartRate(Stretch(3, 0), 30, "male") < CardioEffort.HeartRate(Stretch(6, 15), 30, "male"), "Harder stretches raise the heart rate");
        Check(CardioEffort.HeartRate(Stretch(20, 15), 30, "male") <= CardioEffort.MaxBpm(30) && CardioEffort.MaxBpm(30) == 187, "The heart rate stays under the maximum");
        var day = new PlanDay(0, DayType.Hypertrophy, [new("bench-press", 3, 10, 60, 120), new("dumbbell-press", 4, 10, 20, 120)]);
        Check(PlanEdits.Sets(day, 1).Items[0].Sets == 4 && PlanEdits.Sets(day, -1).Items[1].Sets == 3, "A set more goes to the exercise with fewest, a set less comes from the one with most");
        var full = day with { Items = day.Items.Select(i => i with { Sets = 6 }).ToList() };
        Check(PlanEdits.Sets(full, 1) == full, "Sets stop at six per exercise");
        Check(PlanEngine.Minutes(PlanEdits.Minutes(day, 1)) >= PlanEngine.Minutes(day) + 5 && PlanEngine.Minutes(PlanEdits.Minutes(day, -1)) < PlanEngine.Minutes(day), "Minutes move by lengthening or shortening rests");
        Check(PlanEdits.Minutes(day, -1).Items.All(i => i.RestSeconds >= 45) && PlanEdits.Minutes(PlanEdits.Minutes(PlanEdits.Minutes(day, -1), -1), -1).Items.All(i => i.RestSeconds == 45), "Rests never drop below the day's minimum");
        var ladder = new WeightLadder([new LadderStep(2, 2, 30)]);
        var strongDay = PlanEdits.Strong(day, true, _ => ladder);
        Check(strongDay.Strong && strongDay.Items[0].Sets == 4 && strongDay.Items[1].Kg == 22 && strongDay.Items[0].RestSeconds == 105, "Feeling strong adds a set to big lifts, a heavier weight and less rest");
        var strongOff = PlanEdits.Strong(strongDay, false, _ => ladder);
        Check(!strongOff.Strong && strongOff.Items[0].Sets == 3 && strongOff.Items[0].RestSeconds == 120, "Turning feeling strong off takes the same steps back");
        Check(new[] { "burpee", "kettlebell-swing", "farmer-carry" }.All(id => PlanEngine.Rest(Lift(id), DayType.Hypertrophy) == 30 && PlanEngine.Rest(Lift(id), DayType.Strength) == 30 && PlanEngine.Rest(Lift(id), DayType.Max) == 90), "Conditioning rests for 30 seconds, or 90 on a max day");
        Check(new[] { "knee-push-up", "bench-dip" }.All(id => PlanEngine.Rest(Lift(id), DayType.Hypertrophy) == 45 && PlanEngine.Rest(Lift(id), DayType.Strength) == 75), "Bodyweight work gets short rests");
        var shortDay = day with { Items = [new("burpee", 3, 8, 0, 30), new("bench-press", 3, 8, 60, 45)] };
        var shortStrong = PlanEdits.Strong(shortDay, true, _ => null);
        Check(shortStrong.Items.Select(i => i.RestSeconds).SequenceEqual([30, 45]) && PlanEdits.Strong(shortStrong, false, _ => null).Items.Select(i => i.RestSeconds).SequenceEqual([30, 45]), "Strong on and off preserves rests at their floors");
        var shorter = PlanEdits.Minutes(shortDay, -1);
        Check(shorter.Items.Select(i => i.RestSeconds).SequenceEqual([30, 45]) && PlanEngine.Minutes(shorter) < PlanEngine.Minutes(shortDay) && shorter.Items.Sum(i => i.Sets) < 6, "Shortening a day at its rest floors takes sets off");
        var oneSet = shortDay with { Items = [new("bench-press", 1, 8, 60, 45)] };
        Check(PlanEdits.Minutes(oneSet, -1).Items.SequenceEqual(oneSet.Items), "A single short set cannot get shorter");
        var shortStrength = new PlanDay(0, DayType.Strength, [new("burpee", 3, 8, 0, 30), new("bench-dip", 3, 8, 0, 80), new("bench-press", 4, 5, 60, 180)]);
        var strongStrength = PlanEdits.Strong(shortStrength, true, _ => null);
        Check(strongStrength.Items.Select(i => i.RestSeconds).SequenceEqual([30, 75, 165]) && PlanEdits.Strong(strongStrength, false, _ => null).Items.Select(i => i.RestSeconds).SequenceEqual([30, 80, 180]), "A partially clamped strength rest reverses exactly");
        var shortened = PlanEdits.Minutes(shortStrength, -1);
        Check(shortened.Items.Select(i => i.RestSeconds).SequenceEqual([30, 75, 90]), "Shortening mixed strength work respects each exercise's lower rest limit");
        var oldStrong = day with { Strong = true, Items = [new("burpee", 4, 8, 0, 105)] };
        Check(PlanEdits.Strong(oldStrong, false, _ => null).Items[0].RestSeconds == 120, "A saved strong day from before shorter rests still reverses the old rest step");
        Check(LiftEstimates.Intensity(50, 100) == "warmup" && LiftEstimates.Intensity(70, 100) == "moderate" && LiftEstimates.Intensity(80, 100) == "hard" && LiftEstimates.Intensity(90, 100) == "heavy" && LiftEstimates.Intensity(84, 100) != "heavy", "Set colours follow the share of the max");
        Check(LiftEstimates.WarmUps(new PlanItem("bench-press", 1, 1, 100, 300), null) is [(50, 8), (70, 5), (85, 2)], "A max check has a third warm-up");
        Check(LiftEstimates.WarmUps(new PlanItem("bench-press", 3, 5, 60, 120), null) is [(30, 8), (42, 5)], "Warm-ups ramp at half and 70 percent of the working weight");
        Check(LiftEstimates.Record(new PlanItem("bench-press", 3, 5, 60, 120), 57.5) && !LiftEstimates.Record(new PlanItem("bench-press", 3, 5, 60, 120), 60) && !LiftEstimates.Record(new PlanItem("bench-press", 3, 5, 60, 120), null), "A record needs a logged best to beat");
        var plan = FitnessSetupEntries.Plan(new PlanWeek(new DateOnly(2026, 12, 7), [strongDay with { Day = 0 }]), DateTimeOffset.UnixEpoch);
        Check(plan.DataJson.Contains("\"strong\":true"), "A strong day is saved with the plan");

        // Energy and goal clock.
        Check(Nutrition.Age(new DateOnly(1990, 12, 7), new DateOnly(2026, 12, 6)) == 35 && Nutrition.Age(new DateOnly(1990, 12, 6), new DateOnly(2026, 12, 6)) == 36, "Age counts whole years");
        Check(Math.Abs(Nutrition.RestingKcal("male", 80, 180, 30) - 1780) < 1, "Resting energy for a 30-year-old man is 1780");
        var maintenance = Nutrition.MaintenanceKcal("female", 80, 168, 35, 3);
        Athlete Woman(string type, double? target, int days) => new(monday, new FitnessProfile(monday.AddYears(-35), "female", 168),
            new FitnessGoal(type, monday, monday.AddDays(days), 80, target), new WeightEstimate(80, WeightSource.Trend, monday), [0, 2, 4]);
        Check(Nutrition.Target(Woman("lose", 76, 60)) is { Reason: EnergyReason.Goal } loss && loss.Kcal == (int)Math.Round((maintenance - 513.3) / 10) * 10, "A 4 kg loss over 60 days takes about 513 kcal a day off");
        Check(Nutrition.Target(Woman("lose", 60, 30)) is { Reason: EnergyReason.Pace } fast && fast.Kcal == (int)Math.Round((maintenance - 750) / 10) * 10, "The deficit is limited to 750 and says so");
        Check(Nutrition.Target(Woman("bulk", null, 90))!.Kcal > maintenance, "A bulk adds calories");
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
        var rounds = new CardioProgram("Rounds", [new CardioBlock(300, 4), new CardioBlock(120, 6, 0, 3), new CardioBlock(60, 10), new CardioBlock(300, 4)]);
        var (run, sources) = TreadmillPrograms.Expand(rounds);
        Check(run.Blocks.Count == 8 && run.TotalSeconds == 300 + 3 * 180 + 300 && run.Blocks.All(block => block.Repeats == 1)
            && sources.SequenceEqual([0, 1, 2, 1, 2, 1, 2, 3]), "A repeated pair is written out once per round, in order");
        var stored = FitnessRecords.Program(rounds, DateTimeOffset.FromUnixTimeSeconds(1796000000));
        Check(stored.DataJson.Contains("\"repeats\":3") && stored.DataJson.Split("repeats").Length == 2
            && new FitnessEntry("p", "program", 1796000000, System.Text.Json.JsonSerializer.Deserialize<System.Text.Json.JsonElement>(stored.DataJson)).ToCardioProgram().Blocks.SequenceEqual(rounds.Blocks),
            "Only linked sections save their repeats, and reading them back gives the same program");
        var pairs = new CardioProgramEditor();
        pairs.Load(rounds);
        Check(!pairs.CanLink(1) && !pairs.CanLink(2) && pairs.CanLink(0) == false && pairs.SecondOfPair(2), "A section in a pair, or next to one, cannot start another");
        pairs.Remove(2);
        Check(pairs.Program.Blocks.All(block => block.Repeats == 1), "Removing half of a pair unlinks the other half");
        Check(pairs.SetRepeats(1, 4) && pairs.Program.Blocks[1].Repeats == 4 && !pairs.SetRepeats(2, 2) && pairs.SetRepeats(1, 1) && pairs.CanLink(1),
            "Linking sets the rounds, the last section cannot link, and 1 unlinks");
        // The + works on every section: with the next one, for the last one with the one before, and else with an easy walk.
        var plus = new CardioProgramEditor();
        plus.Load(new("x", [new(60, 6), new(60, 9), new(180, 12, 2)]));
        Check(plus.PairAt(2) == 1 && plus.RepeatMore(2) && plus.Rows[1].Block.Repeats == 2 && plus.RepeatMore(2) && plus.Rows[1].Block.Repeats == 3 && plus.Rows.Count == 3, "The last section repeats with the one before it");
        plus.Load(new("x", [new(60, 6, 0, 3), new(60, 9), new(180, 12, 2)]));
        Check(!plus.CanLink(2) && plus.CanRepeatMore(2) && plus.RepeatMore(2) && plus.Rows.Count == 4 && plus.Rows[2].Block == new CardioBlock(180, 12, 2, 2) && plus.Rows[3].Block == new CardioBlock(120, 4) && plus.Rows[0].Block.Repeats == 3,
            "The last section after a repeated pair gets an easy walk to repeat with");
        plus.Load(new("x", [new(60, 6, 0, TreadmillPrograms.MaxRepeats), new(60, 9)]));
        Check(!plus.CanRepeatMore(0) && !plus.CanRepeatMore(1) && !plus.RepeatMore(1) && !new CardioProgramEditor().CanRepeatMore(-1), "The repeats stop at their limit");
        plus.Load(new("x", Enumerable.Repeat(new CardioBlock(60, 6), CardioProgramEditor.MaxBlocks - 1).Append(new CardioBlock(60, 6)).ToArray()));
        Check(plus.RepeatMore(39) && !plus.CanAdd && plus.Rows.Count == 40, "A full program still links its last two sections");
        // The difficulty control always moves one level, comes back, and stops only at a real limit.
        foreach (var age in new[] { 20, 35, 60 })
        {
            var heart = new TreadmillHeartEstimate(age, null);
            int LevelOf(CardioProgram program) => heart.Level(TreadmillPrograms.Expand(program).Program);
            foreach (var kph in new[] { 3.0, 5, 7, 10 })
            {
                var plain = new CardioProgram("x", [new CardioBlock(300, 4), new CardioBlock(600, kph, 1), new CardioBlock(300, 4)]);
                var level = LevelOf(plain);
                foreach (var way in new[] { -1, 1 })
                {
                    if (TreadmillPrograms.ChangeLevel(plain, way, new(0.5, 25, 0.1), new(0, 15, 0.5), LevelOf, heart.AtMaximum) is not { } moved) continue;
                    Check((LevelOf(moved) - level) * way >= 1 && CardioProgramEditor.ValidProgram(moved) && (way < 0 || moved.Blocks.Where((block, at) => block != plain.Blocks[at]).All(block => !heart.AtMaximum(block))), $"Difficulty moves from {level} at {kph} km/h, age {age}");
                    Check(TreadmillPrograms.ChangeLevel(plain, way, new(0.5, 25, 0.1), null, LevelOf, heart.AtMaximum)?.Blocks.All(block => block.InclinePercent is 0 or 1) ?? true, "A flat treadmill keeps the inclines");
                }
                if (kph <= 5 && age < 60) Check(TreadmillPrograms.ChangeLevel(plain, 1, new(0.5, 25, 0.1), new(0, 15, 0.5), LevelOf, heart.AtMaximum) is not null, $"A walk can get harder at {kph} km/h, age {age}");
                Check(TreadmillPrograms.ChangeLevel(plain, 1, new(0.5, 0.5, 0.1), null, _ => 5, heart.AtMaximum) is null, "Level 5 is the top");
            }
        }
        var shaped = TreadmillPrograms.Step(new CardioProgram("x", [new CardioBlock(300, 4), new CardioBlock(600, 9, 1), new CardioBlock(300, 4)]), 1).Blocks;
        Check(shaped[0] == new CardioBlock(300, 4) && shaped[2] == new CardioBlock(300, 4) && shaped[1].SpeedKmh > 9, "Harder raises the work and leaves the warm-up and cool-down");
        Check(TreadmillPrograms.Step(new CardioProgram("x", [new CardioBlock(60, 25, 15)]), 1).Blocks[0] == new CardioBlock(60, 25, 15), "Difficulty stays inside the treadmill limits");
        Check(TreadmillPrograms.Step(new CardioProgram("x", [new CardioBlock(60, 0.5, 0)]), -1).Blocks[0].SpeedKmh == 0.5, "Easier stops at the lowest speed");
        Check(TreadmillPrograms.NameFor(walk) == "Walk 5 km/h, 5 min" && TreadmillPrograms.NameFor(new CardioProgram("", [new CardioBlock(900, 9), new CardioBlock(600, 5)])) == "Run intervals 9 km/h, 25 min", "Names describe the program");
        var preset = TreadmillPrograms.Preset("lose", 80, 10000);
        Check(preset.Blocks.Count == 6 && preset.Name.Length > 0, "A weight-loss preset is a full interval session");
        Check(TreadmillPrograms.Preset("lose", 80, 80).Blocks.Count < 6, "The preset shrinks to fit the calorie budget");
        Check(TreadmillPrograms.Preset("bulk", 80, 10000).Blocks.Count == 1, "A bulk preset is one easy walk");
        // Equipment, weight ladders, strength levels and bodyweight plans.
        var stack = new WeightLadder([new(5, 5, 60), new(70, 10, 90)]);
        Check(stack.Weights.SequenceEqual([5, 10, 15, 20, 25, 30, 35, 40, 45, 50, 55, 60, 70, 80, 90]), "A machine stack of 5 kg steps to 60 then 10 kg to 90 lists its weights");
        Check(stack.Nearest(64) == 60 && stack.Nearest(66) == 70, "The nearest weight is one the machine has");
        var (near, nearReps) = stack.Pick(100, 8, 2);
        Check(near is 70 or 80 && nearReps >= 5 && nearReps <= 12, "A far-apart pair of weights keeps the reps close to the target");
        var (heavy, heavyReps) = new WeightLadder([new(60, 0, 60), new(70, 0, 70)]).Pick(100, 8, 2);
        Check(heavy == 70 || heavy == 60, "A ladder of single weights works");
        // Dumbbells of 2, 4 and 6 kg for a 6.5 kg max: 6 kg leaves 1 rep, so 4 kg at 11 reps (the target plus 3), not 6 kg x 1.
        Check(new WeightLadder([new(2, 2, 6)]).Pick(6.5, 8, 2) == (4, 11), "A step that leaves too few reps gives way to the lighter weight");
        Check(new WeightLadder([new(20, 2.5, 150)]).Weights.Count == 53, "A barbell ladder counts every plate step");
        Check(!new WeightLadder([new(10, 5, 5)]).Usable && !new WeightLadder([]).Usable, "Broken ladders are not usable");
        var bare = new PlanContext([]);
        var bareSetup = new Dictionary<string, IReadOnlyList<string>> { ["chest"] = ["bench-press", "push-up"], ["legs"] = ["squat", "air-squat"], ["back"] = ["pull-up", "deadlift"], ["core"] = ["plank"] };
        var bareWeek = PlanEngine.Build(monday, [0, 2, 4], bareSetup, "bulk", new Dictionary<string, double> { ["bench-press"] = 100 }, context: bare);
        var bareItems = bareWeek.Days.SelectMany(day => day.Items).ToList();
        Check(bareItems.Count > 0 && bareItems.All(item => item.Kg == 0), "With no equipment nothing has a weight");
        Check(bareItems.All(item => ExerciseCatalog.Find(item.Exercise)!.Possible([])), "With no equipment only floor exercises are planned");
        Check(bareItems.All(item => item.Exercise != "bench-press" && item.Exercise != "deadlift" && item.Exercise != "pull-up"), "Barbell and bar exercises drop out without that equipment");
        var beginner = PlanEngine.Build(monday, [0], bareSetup, "bulk", new Dictionary<string, double>(), context: new PlanContext([], null, new Dictionary<string, int> { ["push"] = 0, ["squat"] = 0 }));
        Check(beginner.Days[0].Items.Any(item => item.Exercise == "wall-push-up"), "A beginner who cannot do a push-up starts on wall push-ups");
        var stronger = PlanEngine.Build(monday, [0], bareSetup, "bulk", new Dictionary<string, double>(), context: new PlanContext(["box"], null, new Dictionary<string, int> { ["push"] = 3 }));
        Check(stronger.Days[0].Items.Any(item => item.Exercise == "decline-push-up"), "A plyo box unlocks decline push-ups at a higher level");
        Check(ExerciseCatalog.AtLevel("push", 4, []) is { Id: "decline-push-up" }, "A harder level needs no box: a chair does");
        Check(StrengthCheck.Level("push", new Dictionary<string, int> { ["push"] = 0 }) == 0 && StrengthCheck.Level("pull", null) == StrengthCheck.DefaultLevel, "Strength answers become levels and skipping gives the middle");
        var gym = new PlanContext(["barbell", "bench", "dumbbell"], new Dictionary<string, WeightLadder> { ["dumbbell"] = new([new(4, 0, 4), new(8, 0, 8), new(12, 0, 12)]) });
        var gymWeek = PlanEngine.Build(monday, [0, 2, 4], new Dictionary<string, IReadOnlyList<string>> { ["arms"] = ["bicep-curl"], ["chest"] = ["bench-press"] }, "bulk",
            new Dictionary<string, double> { ["bicep-curl"] = 20, ["bench-press"] = 90 }, context: gym);
        var curl = gymWeek.Days.SelectMany(day => day.Items).First(item => item.Exercise == "bicep-curl");
        Check(curl.Kg is 4 or 8 or 12, "Dumbbell weights come from the dumbbells the lifter owns");
        var kit = new KitInventory(20, new Dictionary<double, int> { [5] = 3, [10] = 2, [2.5] = 1 }, new Dictionary<double, int> { [15] = 1, [6] = 2 });
        Check(kit.BarbellLoads.SequenceEqual([20, 30, 40, 50]) && kit.Heaviest == 50, "Plates load in pairs: an odd plate and a lone small plate add nothing");
        Check(new KitInventory(20, new Dictionary<double, int> { [2.5] = 40 }, new Dictionary<double, int>()).Heaviest == 115, "A sleeve holds 19 small plates a side, not all 20 pairs");
        Check(new KitInventory(15, new Dictionary<double, int> { [20] = 20 }, new Dictionary<double, int>()).Heaviest == 255, "A 15 kg bar has shorter sleeves: six 20 kg plates a side");
        var lone = new PlanContext(["dumbbell", "bench"], null, null, new KitInventory(20, new Dictionary<double, int>(), new Dictionary<double, int> { [15] = 1 }));
        var loneWeek = PlanEngine.Build(monday, [0, 2, 4], new Dictionary<string, IReadOnlyList<string>> { ["chest"] = ["dumbbell-press", "dumbbell-pullover"], ["back"] = ["dumbbell-row"] }, "bulk",
            new Dictionary<string, double> { ["dumbbell-row"] = 40 }, context: lone);
        var loneItems = loneWeek.Days.SelectMany(day => day.Items).ToList();
        Check(loneItems.All(item => item.Exercise != "dumbbell-press") && loneItems.Any(item => item.Exercise == "dumbbell-pullover"), "A single dumbbell drops exercises that need a pair and keeps one-dumbbell work");
        Check(loneItems.Where(item => item.Exercise == "dumbbell-row").All(item => item.Kg == 15), "A single dumbbell's weight is the one planned");
        Check(KitInventory.Runs([20, 22.5, 25, 30, 40]).Steps.Count == 2, "Exact loads compress into evenly spaced runs for older apps");
        var saved = FitnessState.From([new FitnessEntry("s", "setup", 0, System.Text.Json.JsonDocument.Parse(FitnessSetupEntries.Setup(
            new([0], new Dictionary<string, IReadOnlyList<string>> { ["chest"] = ["floor-press"] }, [], ["dumbbell"], null, null, kit), DateTimeOffset.UnixEpoch).DataJson).RootElement)]);
        Check(saved.Choices?.Kit is { Bar: 20 } back && back.Plates[5] == 3 && back.Dumbbells[15] == 1, "The counted kit survives saving and loading");
        Check(ExerciseCatalog.Available("legs", []).All(exercise => exercise.Required.Count == 0) && ExerciseCatalog.Available("legs", ["barbell", "rack"]).Any(exercise => exercise.Id == "squat"), "The picker lists only what the equipment allows");
        Check(ExerciseCatalog.Unlockable([]).First().Item.Id is "bench" or "barbell" or "dumbbell" or "machine" or "box" or "bands", "The app can suggest equipment that unlocks the most exercises");
        return checks;
    }

    /// <summary>What the plan review of 22 December 2026 found: stuck progressions, heavy good mornings, no repeats, goals without effect, gaps.</summary>
    public static int Blocks()
    {
        var checks = 0;
        void Check(bool value, string message) { if (!value) throw new Exception(message); checks++; }
        var now = DateTimeOffset.Now;
        FitnessEntry Did(string id, int reps) => new(PendingFitness.NewId(), "lift", now.ToUnixTimeSeconds(), System.Text.Json.JsonDocument.Parse(
            FitnessRecords.Lift(new(now, ExerciseCatalog.Find(id)!.Name, [new(0, reps, 0, false)], Timed: ExerciseCatalog.Find(id)!.Hold)).DataJson).RootElement);

        // Every step of a progression leads to one the equipment allows, down to nothing at all.
        foreach (var owned in new string[][] { [], ["pullup-bar"], ["pullup-bar", "bands"], ["bench"], ["box"] })
            foreach (var chain in new[] { "push", "pull", "squat", "bridge", "plank" })
            {
                var steps = ExerciseCatalog.All.Where(exercise => exercise.Chain == chain && exercise.Possible(owned)).ToList();
                if (steps.Count == 0) continue;
                var context = new PlanContext(owned, Strength: new Dictionary<string, int> { ["push"] = 0, ["pull"] = 0, ["squat"] = 0, ["plank"] = 0 }, Age: 30);
                var log = new List<FitnessEntry>();
                for (var step = 0; step < steps.Count; step++)
                {
                    var variant = ExerciseFit.Variant(chain, context.WithProgress(log, 30)!)!;
                    log.Add(Did(variant.Id, variant.Hold ? 60 : 15));
                }
                Check(ExerciseFit.Variant(chain, context.WithProgress(log, 30)!)!.Rank == steps.Max(exercise => exercise.Rank), $"{chain} climbs to its hardest step with {(owned.Length == 0 ? "nothing" : string.Join(" and ", owned))}");
            }

        // A good morning is far lighter than a deadlift, and waits until the legs are strong.
        double Max(string id) => LiftEstimates.StartingMax(ExerciseCatalog.Find(id)!, 85, "male", new Dictionary<string, int> { ["pull"] = 4, ["squat"] = 4 })!.Value;
        Check(Max("good-morning") <= Max("deadlift") * 0.45 && Max("front-squat") < Max("squat") && Max("leg-press") > Max("squat"), "First weights follow the movement");
        var gym = ExerciseCatalog.All.SelectMany(exercise => exercise.Required).Distinct().ToList();
        Check(!new PlanContext(gym, Strength: new Dictionary<string, int> { ["squat"] = 1 }).Offers(ExerciseCatalog.Find("good-morning")!), "A beginner gets no good mornings");

        // A gym lifter keeps the same big lifts for a block of four weeks, whatever the day type; the next block brings others.
        var everything = MuscleGroups.All.ToDictionary(group => group, group => (IReadOnlyList<string>)ExerciseCatalog.In(group).Select(exercise => exercise.Id).ToList());
        var answers = new Dictionary<string, int> { ["push"] = 3, ["pull"] = 2, ["squat"] = 3, ["plank"] = 2 };
        var lifter = new PlanContext(gym, Strength: answers, Age: 30);
        var maxes = ExerciseCatalog.All.Where(exercise => exercise.Weighted).ToDictionary(exercise => exercise.Id, exercise => LiftEstimates.StartingMax(exercise, 80, "male", answers)!.Value);
        var first = new DateOnly(2026, 1, 5).AddDays(7 * 48);
        PlanWeek Week(string goal, int week, IReadOnlyList<int> days, PlanContext? who = null) => PlanEngine.Build(first.AddDays(7 * week), days, everything, goal, maxes, context: who ?? lifter);
        string[] Ids(PlanDay day, params string[] groups) => day.Items.Select(item => ExerciseCatalog.Find(item.Exercise)!).Where(exercise => groups.Contains(exercise.Group)).Select(exercise => exercise.Id).ToArray();
        foreach (var goal in new[] { "strength", "bulk", "cut", "lose", "maintain" })
            foreach (var days in new int[][] { [2], [0, 3], [0, 2, 4], [0, 1, 3, 4], [0, 1, 2, 3, 4], [0, 1, 2, 3, 4, 5] })
            {
                var block = Enumerable.Range(0, 4).Select(week => Week(goal, week, days)).ToList();
                foreach (var day in days)
                {
                    var trained = block.Select(week => week.Days[day]).ToList();
                    Check(trained.Select(planned => string.Join(",", Ids(planned, "chest", "back", "legs").Order())).Distinct().Count() == 1, $"{goal}, {days.Length} days: day {day} keeps its big lifts for four weeks");
                    Check(trained.All(planned => PlanEngine.Minutes(planned) <= PlanEngine.LongestMinutes), $"{goal}, {days.Length} days: day {day} stays within the longest day");
                    if (Ids(trained[0], "legs").Length > 0)
                        Check(trained.All(planned => planned.Items.Any(item => ExerciseCatalog.Find(item.Exercise)!.Category == "quads")), $"{goal}, {days.Length} days: every leg day trains the quads");
                }
                Check(days.Any(day => !Ids(block[0].Days[day], "chest", "back", "legs").SequenceEqual(Ids(Week(goal, 4, days).Days[day], "chest", "back", "legs"))), $"{goal}: the next block brings other lifts");
                if (days.Length > 1) Check(block.All(week => week.Days.Any(day => day.Items.Any(item => ExerciseCatalog.Find(item.Exercise)!.Category == "calves"))), $"{goal}, {days.Length} days: calves come every week");
                foreach (var day in block[3].Days)
                    Check(day.Items.Where(item => item.MaxCheck).All(item => block.Take(3).Any(week => week.Days[day.Day].Items.Any(trained => trained.Exercise == item.Exercise))), $"{goal}, {days.Length} days: the max check tests lifts of the block");
            }

        // Each goal builds a plan of its own.
        int Sets(string goal) => Enumerable.Range(0, 3).Sum(week => Week(goal, week, [0, 2, 4]).Days.Sum(day => day.Items.Sum(item => item.Sets)));
        int Heavy(string goal) => Enumerable.Range(0, 12).Sum(week => Week(goal, week, [0, 2, 4]).Days.Count(day => day.Type == DayType.Strength));
        Check(Sets("bulk") > Sets("strength") && Sets("maintain") < Sets("cut") && Sets("maintain") < Sets("lose"), $"Bulk has the most sets and maintain the fewest ({Sets("bulk")}, {Sets("maintain")})");
        Check(Heavy("strength") > Heavy("cut") && Heavy("cut") > Heavy("bulk"), "Strength has the most heavy days and cutting more than bulking");
        Check(Week("lose", 0, [0, 2, 4]).Days.Any(day => day.Items.Count(item => ExerciseCatalog.Find(item.Exercise)!.Conditioning) > 0), "Losing weight has a finisher that keeps the heart rate up");

        // Nothing at home still trains the back; somebody with dumbbells rows with those. A setup saved before the floor rows has them too.
        var older = everything.ToDictionary(pair => pair.Key, pair => (IReadOnlyList<string>)pair.Value.Where(id => id is not ("doorway-row" or "reverse-snow-angel")).ToList());
        var bare = PlanEngine.Build(first, [0, 2, 4], older, "strength", maxes, context: new PlanContext([], Strength: answers, Age: 30));
        Check(bare.Days.Any(day => day.Items.Any(item => ExerciseCatalog.Find(item.Exercise)!.Category == "row")), "Without equipment the back still rows");
        Check(Enumerable.Range(0, 12).All(week => Week("strength", week, [0, 2, 4], new PlanContext(["dumbbell"], Strength: answers, Age: 30)).Days.All(day => day.Items.All(item => item.Exercise is not ("doorway-row" or "reverse-snow-angel")))), "Dumbbells replace the floor rows");
        return checks;
    }

    private sealed class SequenceComparer : IEqualityComparer<DayType[]>
    {
        public bool Equals(DayType[]? a, DayType[]? b) => a!.SequenceEqual(b!);
        public int GetHashCode(DayType[] value) => value.Aggregate(17, (hash, item) => hash * 31 + (int)item);
    }
}
