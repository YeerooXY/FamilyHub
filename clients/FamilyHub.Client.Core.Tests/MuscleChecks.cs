using FamilyHub.Client.Core;

/// <summary>The muscle data covers every exercise, and simulated lifters get the scores and gaps a coach would give them.</summary>
internal static class MuscleChecks
{
    public static int Run()
    {
        var checks = 0;
        void Check(bool value, string message) { if (!value) throw new Exception("Muscle map: " + message); checks++; }
        var ids = MuscleMap.All.Select(muscle => muscle.Id).ToHashSet();

        // The data: every exercise listed once, shares that add up, only known muscles, and a way to test every muscle.
        foreach (var exercise in ExerciseCatalog.All)
        {
            Check(MuscleMap.Work.TryGetValue(exercise.Id, out var work), exercise.Id + " has muscle shares");
            Check(work!.Shares.Values.Sum() == 100, $"{exercise.Id} shares add up to 100 (got {work.Shares.Values.Sum()})");
            Check(work.Shares.Keys.All(ids.Contains), exercise.Id + " names only known muscles: " + string.Join(",", work.Shares.Keys.Where(key => !ids.Contains(key))));
            Check(work.Standard >= 0 && work.BodyShare is >= 0 and <= 1, exercise.Id + " has a sensible standard");
        }
        Check(MuscleMap.Work.Count == ExerciseCatalog.All.Count, "no muscle rows for unknown exercises");
        foreach (var muscle in MuscleMap.All)
            Check(MuscleMap.TestFor(muscle.Id, null) is not null, muscle.Id + " has a scored test exercise");
        Check(MuscleMap.Work["incline-barbell-press"].Shares["chest-upper"] > MuscleMap.Work["bench-press"].Shares["chest-upper"]
              && MuscleMap.Work["decline-barbell-press"].Shares["chest-lower"] > MuscleMap.Work["bench-press"].Shares["chest-lower"],
            "incline favours the upper chest and decline the lower chest");

        var now = new DateTimeOffset(2026, 12, 8, 18, 0, 0, TimeSpan.Zero);
        LiftLog Lift(string id, double kg, int reps, int daysAgo = 2, int rir = 1) =>
            new(now.AddDays(-daysAgo), ExerciseCatalog.Find(id)!.Name, Enumerable.Repeat(new LoggedSet(kg, reps, rir, false), 3).ToList());
        // Weights where 8 reps at 1-2 in reserve give exactly the standard (about 75 percent of the max).
        double AtStandard(string id, double body) => MuscleMap.Work[id].Standard * body / (1 + (8 + 1.5) / 30.0) - MuscleMap.Work[id].BodyShare * body;

        // A balanced intermediate at the standard on a full program scores about 50 everywhere and has no strength gaps.
        string[] program = ["bench-press", "incline-barbell-press", "decline-barbell-press", "overhead-press", "lateral-raise", "face-pull", "rear-delt-fly",
            "barbell-row", "lat-pulldown", "chest-supported-row", "barbell-shrug", "bicep-curl", "hammer-curl", "skull-crusher", "wrist-curl", "reverse-wrist-curl",
            "squat", "romanian-deadlift", "leg-curl", "hip-thrust", "hip-abduction", "hip-adduction", "standing-calf-raise", "cable-crunch", "back-extension", "cuban-press", "landmine-press"];
        var balanced = program.Select(id => Lift(id, AtStandard(id, 80), 8)).ToList();
        var states = MuscleMap.States(balanced, 80, "male", now);
        Check(states.Where(state => state.Score is not null).All(state => Math.Abs(state.Score!.Value - 50) < 3),
            "a lifter at the standard scores about 50 on every muscle: " + string.Join(", ", states.Where(s => s.Score is { } v && Math.Abs(v - 50) >= 3).Select(s => $"{s.Muscle.Id} {s.Score:0}")));
        var balancedGaps = MuscleMap.Gaps(states, now);
        Check(!balancedGaps.Any(gap => gap.Kind is "partner" or "behind"), "a balanced lifter has no strength gaps");
        Check(states.Single(state => state.Muscle.Id == "chest-mid").WeekSets > 2.5, "hard sets this week count toward the chest");

        // A push-only lifter: chest and front delts strong, pulling never done; the back and rear delts are untested and suggested.
        var push = new[] { "bench-press", "incline-barbell-press", "overhead-press", "skull-crusher", "chest-fly" }.Select(id => Lift(id, AtStandard(id, 80) * 1.2, 8)).ToList();
        var pushGaps = MuscleMap.Gaps(MuscleMap.States(push, 80, "male", now), now);
        Check(pushGaps.Any(gap => gap.Muscle == "delt-rear" && gap.Kind == "untested") && pushGaps.Any(gap => gap.Muscle == "lats" && gap.Kind == "untested"),
            "a push-only lifter is asked to test rear delts and lats");
        Check(MuscleMap.TestFor("delt-rear", null)?.Id is "reverse-pec-deck" or "face-pull" or "rear-delt-fly", "the rear delt test is a rear delt exercise");

        // Strong chest, weak upper back: the middle traps fall behind their partner and rows are suggested.
        var weakBack = push.Concat(new[] { "barbell-row", "chest-supported-row" }.Select(id => Lift(id, AtStandard(id, 80) * 0.6, 8))).ToList();
        var backGaps = MuscleMap.Gaps(MuscleMap.States(weakBack, 80, "male", now), now);
        Check(backGaps.Any(gap => gap.Muscle == "traps-mid" && gap.Kind == "partner" && gap.Partner == "chest-mid"), "a weak upper back is flagged against the chest");
        Check(MuscleMap.Suggestions("traps-mid", null).Any(exercise => exercise.Category == "row" || exercise.Category == "rear"), "rows or rear-delt work fix the upper back");

        // Flat bench strong, incline weak: the upper chest lags the middle chest.
        var flatOnly = new[] { Lift("bench-press", AtStandard("bench-press", 80) * 1.3, 8), Lift("incline-barbell-press", AtStandard("incline-barbell-press", 80) * 0.7, 8) };
        var chest = MuscleMap.States(flatOnly, 80, "male", now).ToDictionary(state => state.Muscle.Id);
        Check(chest["chest-upper"].Score < chest["chest-mid"].Score, "a weak incline press shows a weaker upper chest");

        // Women are scored against women's standards: the same relative strength gives the same score.
        var woman = MuscleMap.ExerciseScore("bench-press", [Lift("bench-press", AtStandard("bench-press", 60) * 0.6, 8)], 60, "female", now);
        var womanLegs = MuscleMap.ExerciseScore("squat", [Lift("squat", AtStandard("squat", 60) * 0.8, 8)], 60, "female", now);
        Check(woman is { } upper && Math.Abs(upper - 50) < 2 && womanLegs is { } lower && Math.Abs(lower - 50) < 2, "women's standards: 60 percent upper body, 80 percent legs");

        // Starting weights and ranks share one rule (owner, 8 Dec 2026: they said 0.8 and 0.75). A hinge filed under back counts as lower body in both.
        Check(StrengthScaling.LowerBody("deadlift") && StrengthScaling.LowerBody("squat") && !StrengthScaling.LowerBody("bench-press"), "hinges and squats are lower body, presses are not");
        foreach (var id in new[] { "squat", "deadlift", "bench-press", "barbell-row" })
        {
            var exercise = ExerciseCatalog.Find(id)!;
            var startShare = LiftEstimates.StartingMax(exercise, 60, "female", null) / LiftEstimates.StartingMax(exercise, 60, "male", null);
            var rankShare = MuscleMap.ExerciseScore(id, [Lift(id, 50, 5)], 60, "male", now) / MuscleMap.ExerciseScore(id, [Lift(id, 50, 5)], 60, "female", now);
            Check(startShare is { } s && rankShare is { } r && Math.Abs(s - r) < 0.02, $"{id}: starting weights and ranks scale women the same ({startShare:0.00} and {rankShare:0.00})");
        }
        Check(Math.Abs(StrengthScaling.Factor("squat", "other") - 0.9) < 1e-9 && Math.Abs(StrengthScaling.Factor("bench-press", "other") - 0.8) < 1e-9, "other takes the midpoint");

        // Bodyweight work counts: 20 push-ups at 80 kg is about intermediate.
        var pushUps = MuscleMap.ExerciseScore("push-up", [Lift("push-up", 0, 20)], 80, "male", now);
        Check(pushUps is > 40 and < 60, $"20 push-ups score about intermediate (got {pushUps:0})");

        // A muscle last trained two weeks ago is flagged as stale.
        var stale = MuscleMap.Gaps(MuscleMap.States([Lift("standing-calf-raise", 100, 10, daysAgo: 14), Lift("squat", 100, 8)], 80, "male", now), now);
        Check(stale.Any(gap => gap.Muscle == "calves" && gap.Kind == "stale") && !stale.Any(gap => gap.Muscle == "quads" && gap.Kind == "stale"), "calves untrained for 14 days are flagged");

        // Ranks: the standard is Steel III, half of it Copper, 1.8 times it Titan II, twice it Diamond; every muscle has a size; overall needs 60 percent of the body.
        Check(MuscleRank.Of(50).Label == "Steel III" && MuscleRank.Of(25).Label == "Copper II" && MuscleRank.Of(100).Label == "Diamond" && MuscleRank.Of(90).Label == "Titan II"
              && MuscleRank.Of(0).Label == "Stone III" && MuscleRank.Of(49.9).Label == "Iron I", "tiers and divisions follow the share of the standard");
        Check(MuscleMap.All.All(muscle => MuscleRank.Size.ContainsKey(muscle.Id)), "every muscle has a size for the overall rank");
        Check(MuscleRank.Overall(states).Rank?.Tier == 4, "a balanced intermediate ranks Steel overall");
        Check(MuscleRank.Overall(MuscleMap.States(push, 80, "male", now)) is { Rank: null, Scored: < 0.6 }, "a push-only lifter has no overall rank until more is tested");
        Check(MuscleRank.Region(states, "legs")?.Tier == 4 && MuscleRank.Region(MuscleMap.States(push, 80, "male", now), "legs") is null, "regions rank from their scored muscles");

        // Freshness goes by calendar days where the lifter is: three days fresh, then a few days, stale from ten, never without data.
        Check(MuscleView.Freshness(null, now) == "never" && MuscleView.Days(null, now) is null, "an untrained muscle has no freshness");
        Check(MuscleView.Freshness(now, now) == "fresh" && MuscleView.Freshness(now.AddDays(-3), now) == "fresh" && MuscleView.Freshness(now.AddDays(-4), now) == "recent"
              && MuscleView.Freshness(now.AddDays(-9), now) == "recent" && MuscleView.Freshness(now.AddDays(-10), now) == "stale", "freshness changes at four and ten days");
        Check(MuscleView.Days(now.AddHours(-19), now) == 1 && MuscleView.Days(now.AddHours(1), now) == 0, "last night is yesterday and a clock ahead is today");
        Check(MuscleView.Days(new DateTimeOffset(2026, 12, 7, 23, 30, 0, TimeSpan.Zero), new DateTimeOffset(2026, 12, 8, 2, 0, 0, TimeSpan.FromHours(1))) == 0, "days count in the lifter's time zone");

        // Main targets and helpers by share; every exercise has a main target and no muscle is both.
        foreach (var exercise in ExerciseCatalog.All)
            Check(MuscleView.Primary(exercise.Id).Count > 0 && !MuscleView.Primary(exercise.Id).Intersect(MuscleView.Secondary(exercise.Id)).Any(), exercise.Id + " splits into main and helping muscles");
        Check(MuscleView.Primary("bench-press").SequenceEqual(["chest-mid"]) && MuscleView.Secondary("bench-press").Take(2).SequenceEqual(["triceps", "delt-front"]), "the bench press targets the middle chest, helped by triceps and front delts");
        Check(MuscleView.Primary("barbell-row").SequenceEqual(["lats", "traps-mid", "rhomboids"]) && !MuscleView.Secondary("barbell-row").Contains("brachialis"), "a row targets the whole upper back and traces are left out");
        Check(MuscleView.Primary("no-such-lift").Count == 0 && MuscleView.Trained(["no-such-lift"]).Count == 0, "an unknown exercise works no muscle");
        Check(MuscleView.Trained(["bench-press", "leg-curl"]).SetEquals(["chest-mid", "delt-front", "triceps", "hamstrings"]), "a day's trained muscles use the share that counts as trained");

        // Suggestions fit the lifter: owned equipment, ticked machines and their own step of a progression.
        var home = new PlanContext(["dumbbell", "bench"]);
        Check(MuscleMap.All.SelectMany(muscle => MusclePlan.Suggested(muscle.Id, home, [])).All(home.Allows), "suggestions only use owned equipment");
        Check(MuscleMap.All.SelectMany(muscle => MusclePlan.Suggested(muscle.Id, new(["dumbbell", "bench", "machine"]), [], 99)).All(exercise => !exercise.Required.Contains("machine")), "unticked machines are not suggested");
        Check(MuscleMap.All.All(muscle => MusclePlan.Suggested(muscle.Id, home, [], 99).Where(exercise => exercise.Chain is not null).GroupBy(exercise => exercise.Chain).All(chain => chain.Count() == 1)), "one step of each progression");
        Check(MusclePlan.Test("chest-mid", home, []) is { } chestTest && MuscleMap.Work[chestTest.Id].Standard > 0 && home.Allows(chestTest), "the test lift is scored and fits the equipment");

        // Adding: the next workout with room, a max check for big lifts only, today when no workout is left, and nothing when full.
        var curl = ExerciseCatalog.Find("bicep-curl")!;
        var squat = ExerciseCatalog.Find("squat")!;
        PlanItem Item(string id) => new(id, 3, 10, 0, 60);
        PlanWeek Week(params PlanDay[] lifts) => new(new DateOnly(2026, 12, 7), Enumerable.Range(0, 7).Select(day => lifts.FirstOrDefault(lift => lift.Day == day) ?? new PlanDay(day, DayType.Rest, [])).ToList());
        var week = Week(new(1, DayType.Max, [Item("bench-press")]), new(3, DayType.Hypertrophy, [Item("barbell-row")]));
        Check(MusclePlan.DayFor(week, 0, squat) == 1 && MusclePlan.DayFor(week, 0, curl) == 3 && MusclePlan.DayFor(week, 5, curl) == 5, "an exercise goes to the next workout that suits it");
        var full = Week(new PlanDay(2, DayType.Hypertrophy, ExerciseCatalog.All.Take(PlanEngine.MaxItems(DayType.Hypertrophy)).Select(exercise => Item(exercise.Id)).ToList()));
        Check(MusclePlan.DayFor(full, 0, curl) is null, "a full week has no day for another exercise");
        var none = new Dictionary<string, double>();
        var added = MusclePlan.Add(week, 3, curl, none, null);
        Check(MusclePlan.Planned(added, 0, "bicep-curl")?.Day == 3 && added.Days[3].Items.Count == 2 && MusclePlan.Planned(added, 4, "bicep-curl") is null
              && MusclePlan.Add(added, 3, curl, none, null).Days[3].Items.Count == 2, "an exercise is added once and found from its day on");
        var rest = MusclePlan.Add(week, 5, curl, none, null);
        Check(rest.Days[5] is { Type: DayType.Hypertrophy, Items.Count: 1 } && MusclePlan.Remove(rest, 5, "bicep-curl").Days[5].Type == DayType.Rest, "a rest day becomes a workout and turns back when emptied");
        Check(MusclePlan.Add(week, 1, curl, none, null, first: true).Days[1].Items[0] is { Exercise: "bicep-curl", Reps: > 1 }, "a small lift on a max check comes first with normal sets");
        var moved = MusclePlan.Add(added, 3, curl, none, null, first: true).Days[3].Items;
        Check(moved.Select(item => item.Exercise).SequenceEqual(["bicep-curl", "barbell-row"]) && moved[0] == added.Days[3].Items[1], "a test already in the workout moves first with its sets unchanged");
        return checks + MuscleDrawingChecks.Run();
    }
}
