using FamilyHub.Client.Core;

// Owner's report, 21 Dec 2026: a family member's warm-up went better than planned and the sets beat the plan, yet the weight stayed and a
// same-weight record went uncelebrated; and a failed rep after a done one should lighten the next set, then also cut its reps.
internal static class LiftFeedbackChecks
{
    public static int Run()
    {
        var checks = 0;
        void Check(bool condition, string message) { if (!condition) throw new Exception(message); checks++; }
        var started = DateTimeOffset.FromUnixTimeSeconds(1796000000);

        // The same top weight for more reps after a first-ever heavier set is a record; equal or fewer is not.
        var first = new LiftSet(25, 8, 3);
        Check(SetOutcomes.RepRecord(new LiftSet(25, 14, 0), LiftEngine.EstimatedMax(first), 25), "25 x 14 after 25 x 8 @3 is a rep record");
        Check(!SetOutcomes.RepRecord(new LiftSet(25, 8, 3), LiftEngine.EstimatedMax(first), 25), "repeating a set is no record");
        Check(!SetOutcomes.RepRecord(new LiftSet(22.5, 20, 0), LiftEngine.EstimatedMax(first), 25), "a lighter set is no record here");
        var graded = SetOutcomes.Grade([new LoggedSet(20, 8, 5, false), new LoggedSet(25, 8, 3, false), new LoggedSet(25, 14, 0, false)], 20, 20);
        Check(graded[1].Outcome == SetOutcome.Record && graded[2].Outcome == SetOutcome.Record, "history marks both records, got " + string.Join(",", graded.Select(g => g.Outcome)));

        // Fresh proof of strength is not averaged down by an older, lower estimate.
        Check(Math.Abs(LiftEngine.Blend(new LiftSet(25, 14, 0), 20) - LiftEngine.EstimatedMax(new LiftSet(25, 14, 0))) < 1e-9, "a stronger set counts in full");

        // A warm-up far above its ramp raises the first working weight.
        var engine = new LiftEngine(TargetReps: 8, Weights: [5, 7.5, 10, 12.5]);
        var session = new WorkoutSession("Incline dumbbell press", 7.5, null, started, engine);
        session.Log(7.5, 12, 4);
        while (session.IsWarmup) session.SkipWarmup();
        Check(session.Target!.WeightKg == 10, "a strong warm-up raises the working weight, got " + session.Target.WeightKg);

        // One failed rep lightens the next set; a second failure also asks only for the reps reached.
        var tired = new WorkoutSession("Lat pulldown", 25, null, started, new LiftEngine(TargetReps: 8, Weights: [15, 20, 25, 30]));
        while (tired.IsWarmup) tired.SkipWarmup();
        tired.Log(25, 6, WorkoutMoments.Failure);
        Check(tired.Target!.WeightKg == 20 && tired.Target.Reps == 8, "one failure: lighter, same reps, got " + tired.Target);
        tired.Log(20, 5, WorkoutMoments.Failure);
        Check(tired.Target!.WeightKg == 15 && tired.Target.Reps == 5, "two failures: lighter and fewer reps, got " + tired.Target);
        // 2.5 kg x 11 with 5+ left: the jump to 5 kg asks for about half the reps; acing that keeps 5 kg and climbs the reps.
        var jump = new WorkoutSession("Lateral raise", 2.5, null, started, new LiftEngine(TargetReps: 11, Weights: [2.5, 5, 7.5]));
        while (jump.IsWarmup) jump.SkipWarmup();
        jump.Log(2.5, 11, 5);
        Check(jump.Target!.WeightKg == 5 && jump.Target.Reps is >= 3 and <= 6, "a doubled weight asks for fewer reps, got " + jump.Target);
        jump.Log(5, jump.Target.Reps, 5);
        Check(jump.Target!.WeightKg == 5 && jump.Target.Reps > 6, "acing the lighter ask keeps the weight and adds reps, got " + jump.Target);
        // Owner, 23 Dec 2026: a bench dip with 10 kg for 4 reps, 1-2 left, was followed by 10 kg x 8.
        var dip = new WorkoutSession("Bench dip", 0, null, started, new LiftEngine(TargetReps: 8, MaxSets: 4, OnBody: true));
        dip.Log(10, 4, 1);
        Check(dip.Target is { WeightKg: 10, Reps: 4 }, "a heavy dip asks for the same reps again, got " + dip.Target);
        dip.Log(10, 4, 3);
        Check(dip.Target is { WeightKg: 10, Reps: 5 or 6 }, "reps to spare ask for a little more, got " + dip.Target);
        dip.Log(10, 3, WorkoutMoments.Failure);
        Check(dip.Target is { WeightKg: 7.5, Reps: <= 3 }, "a failed rep takes weight off, got " + dip.Target);
        // The same for a weight the lifter cannot lower.
        var only = new WorkoutSession("Goblet squat", 10, null, started, new LiftEngine(TargetReps: 8, MaxSets: 4, Weights: [10]));
        while (only.IsWarmup) only.SkipWarmup();
        only.Log(10, 4, 1);
        Check(only.Target is { WeightKg: 10, Reps: 4 }, "the lightest weight asks for fewer reps, got " + only.Target);
        // The next session of a bodyweight exercise never drops because the last one had weight on.
        var bench = ExerciseCatalog.Find("bench-dip")!;
        int? After(params LoggedSet[] sets) => BodyweightReps.Next([new LiftLog(started, bench.Name, sets)], started.AddDays(2), DayType.Hypertrophy, bench);
        Check(After(new LoggedSet(10, 4, 1, false)) == BodyweightReps.Start(DayType.Hypertrophy, bench), "loaded dips do not lower the next plan");
        Check(After(new LoggedSet(0, 12, 2, false), new LoggedSet(10, 4, 1, false)) == 12, "the set without weight sets the reps");
        // Weight added once is planned the next time, after a warm-up with the body alone (owner, 23 Dec 2026: "0 kg when it needs weight").
        double Added(Exercise exercise, int days, params LoggedSet[] sets) => BodyweightReps.AddedKg([new LiftLog(started, exercise.Name, sets)], started.AddDays(days), exercise);
        LoggedSet[] dips = [new(0, 8, 5, false), new(5, 9, 5, false), new(10, 4, 1, false), new(5, 10, 3, false)];
        Check(Added(bench, 2, dips) == 7.5, "dips go on between the weight that was easy and the one that was not, got " + Added(bench, 2, dips));
        Check(Added(bench, 60, dips) == 2.5, "after a break the added weight starts lower, got " + Added(bench, 60, dips));
        Check(Added(bench, 2, new LoggedSet(5, 8, 1, false)) == 5, "a weight that just reached the reps stays");
        Check(Added(bench, 2, new LoggedSet(2.5, 3, 0, false)) == 0, "a weight that was far too heavy comes off");
        Check(Added(bench, 2, new LoggedSet(0, 12, 2, false)) == 0, "dips without weight stay without");
        var band = ExerciseCatalog.Find("band-pushdown")!;
        Check(Added(band, 2, new LoggedSet(10, 12, 5, false), new LoggedSet(15, 10, 3, false)) == 15, "a band keeps to the bands used");
        var maxes = LiftEstimates.Maxes([new LiftLog(started, bench.Name, dips)], new Athlete(DateOnly.FromDateTime(started.DateTime), null, null, null, []), null, started.AddDays(2));
        Check(maxes[bench.Id] == 7.5 && PlanEngine.Item(bench, DayType.Hypertrophy, maxes, null) is { Kg: 7.5, Reps: 8 }, "every plan starts the dips with the weight");
        var loaded = new WorkoutSession(bench.Name, 7.5, null, started, new LiftEngine(TargetReps: 8, MaxSets: 3, OnBody: true));
        Check(loaded.Warmups is [{ WeightKg: 0, Reps: 6 }], "weighted dips warm up with the body alone");
        Check(new WorkoutSession(band.Name, 15, null, started, new LiftEngine(TargetReps: 12, OnBody: true, Band: true)).Warmups.Count == 0, "a band has no lighter warm-up");
        return checks;
    }
}

// The cool-down follows the day's exercises (owner, 21 Dec 2026).
internal static class StretchChoiceChecks
{
    public static int Run()
    {
        var checks = 0;
        void Check(bool condition, string message) { if (!condition) throw new Exception(message); checks++; }
        var pull = StretchPlan.For("full", ["Lat pulldown", "Chest-supported row", "Incline dumbbell press", "Pec deck"]).Select(stretch => stretch.Id).ToList();
        Check(pull.Count == 6 && pull[^1] == "child" && pull.Take(3).Contains("shoulder") && pull.Take(3).Contains("chest"), "an upper-body day stretches chest and shoulders first, got " + string.Join(",", pull));
        Check(!pull.Take(3).Contains("quad"), "no quad stretch at the top of an upper-body day");
        var legs = StretchPlan.For("full", ["Barbell squat", "Calf raise"]).Select(stretch => stretch.Id).ToList();
        Check(legs[0] == "quad" && legs.Contains("calf"), "a squat day starts with quads and includes calves, got " + string.Join(",", legs));
        Check(StretchPlan.For("legs", []).Select(stretch => stretch.Id).SequenceEqual(StretchPlan.For("legs").Select(stretch => stretch.Id)), "no exercises falls back to the day focus");
        return checks;
    }
}
