using FamilyHub.Client.Core;

// Timed exercises (22 Dec 2026): sets in seconds, carries with a weight, and the logs made in reps before that.
internal static class TimedChecks
{
    public static int Run()
    {
        var checks = 0;
        void Check(bool condition, string message) { if (!condition) throw new Exception(message); checks++; }
        var now = DateTimeOffset.FromUnixTimeSeconds(1797000000);
        Exercise Lift(string id) => ExerciseCatalog.Find(id)!;
        LiftLog Carry(int daysAgo, bool timed, params (double Kg, int Reps)[] sets) =>
            new(now.AddDays(-daysAgo), "Farmer carry", sets.Select(set => new LoggedSet(set.Kg, set.Reps, 0, false)).ToList(), Timed: timed);

        Check(Lift("farmer-carry") is { Hold: true, Weighted: true } && Lift("suitcase-carry") is { Hold: true, Weighted: true }, "Carries are timed with a weight");
        Check(Lift("jump-rope") is { Hold: true, Weighted: false } && Lift("battle-ropes") is { Hold: true, Weighted: false } && Lift("plank") is { Hold: true, Weighted: false }, "Rope work and holds are timed without one");
        Check(ExerciseForm.Cues("battle-ropes").Count == 3 && ExerciseRegions.Of(Lift("battle-ropes")) == ExerciseRegions.Of(Lift("jump-rope")), "Battle ropes have cues and a region");

        // A log says whether its numbers are seconds, and a carry logged in reps stays in reps.
        var old = Carry(10, false, (17.5, 15));
        var saved = FitnessRecords.Lift(Carry(1, true, (20, 240))).ToEntry();
        Check(!old.InSeconds && WorkoutRecents.Read(FitnessRecords.Lift(old).ToEntry()) is { InSeconds: false }, "A carry logged in reps reads as reps");
        Check(WorkoutRecents.Read(saved) is { InSeconds: true, Timed: true } read && read.Sets[0].Reps == 240, "Four minutes survive saving");
        Check(new LiftLog(now, "Plank", [new(0, 45, 0, false)]).InSeconds && !new LiftLog(now, "Bench press", [new(60, 8, 2, false)]).InSeconds, "Older holds were in seconds, lifts never are");
        Check(WorkoutRecents.Read(FitnessRecords.Lift(Carry(1, false, (20, 240))).ToEntry()) is null, "240 reps stay invalid");

        // During the workout: no warm-ups, the weight stays unless a set falls well short.
        var session = new WorkoutSession("Farmer carry", 20, null, now, new LiftEngine(TargetReps: 40, MaxSets: 3, Weights: [15, 17.5, 20, 22.5]), timed: true);
        Check(!session.IsWarmup && session.Target == new SetTarget(20, 40, 0), "A timed set starts at its weight and time");
        Check(session.Log(20, 43, 0) && session.Target == new SetTarget(20, 40, 0), "A longer set keeps the weight and time");
        Check(session.Log(20, 22, 0) && session.Target == new SetTarget(17.5, 40, 0), "A set well short drops one weight");
        Check(!session.Log(17.5, 601, 0) && session.Log(17.5, 200, 0) && session.IsFinished && session.Result().InSeconds, "Up to ten minutes, and the log is marked");

        // Between sessions.
        double Up(double kg) => kg + 2.5;
        double Down(double kg) => Math.Floor(kg / 2.5) * 2.5;
        double? Next(params LiftLog[] logs) => TimedSets.NextKg(logs, now, 40, Up, Down);
        Check(Next() is null && Next(old) == 17.5, "The weight of an older carry stays");
        Check(Next(old, Carry(2, true, (20, 40), (20, 45))) == 22.5, "Every set on time goes up");
        Check(Next(Carry(2, true, (20, 40), (20, 35))) == 20, "Nearly on time repeats");
        Check(Next(Carry(2, true, (20, 20), (20, 15))) == 17.5, "Well short goes down");
        Check(Next(Carry(60, true, (20, 45))) == 17.5, "A long break goes down");

        // Seconds never reach the one-rep-max formulas.
        var mixed = new[] { old, Carry(2, true, (20, 120)) };
        Check(LiftProgression.Estimate([mixed[1]], now) is null && !WorkoutRecents.Maxes(mixed, now).ContainsKey("farmer-carry"), "No estimated max from seconds");
        var maxes = LiftEstimates.Maxes(mixed, new Athlete(DateOnly.FromDateTime(now.LocalDateTime), null, null, null, []), null, now);
        Check(maxes["farmer-carry"] == 20, "A carry plans from the weight carried last");

        // Records: heavier, or longer at the heaviest weight.
        SetOutcome Last(double? best, double? heaviest, params (double, int)[] sets) => SetOutcomes.Grade(Carry(0, true, sets).Sets, best ?? 0, heaviest, true)[^1].Outcome;
        Check(TimedSets.Best([old]) is null && TimedSets.Best(mixed) == 2400, "The best is the longest at the heaviest weight");
        Check(Last(null, 17.5, (17.5, 40)) != SetOutcome.Record, "The first timed set is no record against reps");
        Check(Last(800, 20, (20, 45)) == SetOutcome.Record && Last(800, 20, (20, 40)) != SetOutcome.Record && Last(800, 20, (22.5, 20)) == SetOutcome.Record && Last(800, 20, (17.5, 90)) != SetOutcome.Record, "Longer or heavier is a record");
        Check(Last(800, 20, (22.5, 20), (22.5, 30)) == SetOutcome.Record, "Longer at a weight new today is a record too");
        Check(LiftRecords.Best(mixed, "Farmer carry") is { InSeconds: true, Kg: 20, Reps: 120 }, "Records say they are seconds");
        var days = WorkoutDays.Group(mixed.Select((log, at) => FitnessRecords.Lift(log, new string((char)('a' + at), 32)).ToEntry()));
        Check(days[0].VolumeKg == 0 && days[1].VolumeKg == 17.5 * 15, "Seconds add no kilos");
        Check(WorkoutDays.Change(new("farmer-carry", 3, 40, 17.5, 30), [days[1]], DateOnly.FromDateTime(now.LocalDateTime)) is { New: false, Reps: 0, Kg: 0 }, "Seconds are not compared with reps");

        // The plan.
        var item = PlanEngine.Item(Lift("farmer-carry"), DayType.Hypertrophy, maxes, null);
        Check(item is { Reps: 40, Kg: 20, Sets: 3 }, $"A carry is planned in seconds with its weight ({item})");
        Check(MusclePlan.Filled(item with { Reps = 8 }, DayType.Hypertrophy, maxes, null) == item && MusclePlan.Filled(item, DayType.Hypertrophy, maxes, null) == item, "A carry planned in reps turns into seconds once");
        Check(MusclePlan.Filled(new("jump-rope", 3, 12, 0, 30), DayType.Hypertrophy, maxes, null) == new PlanItem("jump-rope", 3, 60, 0, 30), "So does the jump rope");
        var week = new PlanWeek(PlanEngine.MondayOf(DateOnly.FromDateTime(now.LocalDateTime)), [new(6, DayType.Hypertrophy, [item])]);
        Check(LiftProgression.Refresh(week, 0, mixed, null, now).Days[0].Items[0] is { Kg: 22.5, Reps: 40 }, "The next carry goes up a step");
        Check(WorkoutOverview.Rows([item], null, new HashSet<string>(), [])[0].Figures == "3 \u00d7 40 s"
            && WorkoutOverview.Rows([item], null, new HashSet<string> { "farmer-carry" }, [mixed[1]])[0].Figures == "20 kg \u00d7 120 s", "The overview shows seconds");
        return checks;
    }
}
