using System.Text.Json;
using FamilyHub.Client.Core;

internal static class WorkoutChecks
{
    public static int Run()
    {
        var checks = 0;
        void Check(bool condition, string message)
        {
            if (!condition) throw new Exception(message);
            checks++;
        }

        var started = DateTimeOffset.FromUnixTimeSeconds(1796000000);
        const string exercise = "Flat dumbbell bench";
        WorkoutSession Begin(double weight = 27.5, double? previous = null) => new(exercise, weight, previous, started);
        WorkoutSession Working(double weight = 27.5, double? previous = null)
        {
            var session = Begin(weight, previous);
            while (session.SkipWarmup()) { }
            return session;
        }

        var session = Begin();
        Check(session.Warmups.SequenceEqual([new LiftSet(15, 6, 4), new(20, 5, 4), new(25, 3, 4)]), "Workout uses the engine warm-up plan");
        Check(!session.Finish(), "An empty workout cannot be finished");
        Check(session.Log(15, 6, 3) && session.SkipWarmup() && session.SkipWarmup(), "Warm-ups can be logged or skipped");
        Check(session.Target == new SetTarget(27.5, 8, 2) && session.SetNumber == 1, "First work set starts at the entered weight");
        Check(!session.Log(double.NaN, 8, 2) && !session.Log(27.5, 101, 2) && !session.Log(27.5, 8, 6) && !session.Log(27.5, 8, -2)
            && session.Sets.Count == 1, "Out-of-range set data does not advance the session");
        Check(session.Log(27.5, 8, 0) && session.Target?.WeightKg == 25, "Zero reserve reduces the next load");
        Check(session.Log(25, 5, 0) && session.IsFinished && session.Target is null, "A performance drop ends the exercise");
        Check(!session.Log(25, 8, 2), "A finished exercise cannot log another set");
        var record = FitnessRecords.Lift(session.Result("Bench two"));
        using var data = JsonDocument.Parse(record.DataJson);
        var saved = WorkoutRecents.Read(new FitnessEntry(record.Id, record.Kind, record.At, data.RootElement));
        Check(record.At == started.ToUnixTimeSeconds() && saved?.Note == "Bench two" &&
            saved.Sets.Select(set => set with { Goal = null }).SequenceEqual([new LoggedSet(15, 6, 3, true), new(27.5, 8, 0, false), new(25, 5, 0, false)]),
            "One lift record keeps the start time, actual sets, warm-up flag and note");
        Check(!WorkoutRecents.Matches(saved!, "Incline bench") && WorkoutRecents.Matches(saved!, " flat DUMBBELL bench "), "Recent names match case-insensitively");

        var estimate = LiftEngine.Blend(new LiftSet(25, 5, 0), LiftEngine.EstimatedMax(new LiftSet(27.5, 8, 0)));
        Check(WorkoutRecents.Estimate([saved!]) == estimate && WorkoutSession.SuggestedStart(estimate) == 22.5,
            "Last workout's blended estimate uses working sets and rounds the next start");
        var rested = Working();
        Check(rested.Log(27.5, 8, 5) && rested.Target?.WeightKg == 30, "More reserve increases the next load");
        var shortSet = Working();
        Check(shortSet.Log(27.5, 6, 2) && shortSet.Target?.WeightKg == 25, "Fewer reps reduce the next load");
        var failure = Working(previous: 60);
        Check(failure.Log(27.5, 12, 0) && failure.Target?.WeightKg == 27.5, "Zero reserve caps the target despite a high previous estimate");
        var heavy = Working(500);
        Check(heavy.Log(500, 100, 5) && heavy.Target?.WeightKg == 500, "The target stays within the server weight limit");
        var steady = Working();
        var engine = new LiftEngine();
        for (var index = 0; index < engine.MaxSets; index++)
            Check(steady.Log(27.5, 8, 2) && steady.IsFinished == (index == engine.MaxSets - 1), "The engine enforces its working-set limit");
        Check(WorkoutRecents.Read(new FitnessEntry("bad", "lift", 0, data.RootElement.GetProperty("sets"))) is null,
            "Invalid history rows do not prevent other workouts from loading");
        // The day's plan sets the reps and number of sets; a set can carry its duration; zero reps is a failed lift.
        var planned = new WorkoutSession(exercise, 60, null, started, new LiftEngine(TargetReps: 5, MaxSets: 3));
        while (planned.SkipWarmup()) { }
        Check(planned.Target == new SetTarget(60, 5, 2) && planned.PlannedSets == 3, "A planned exercise uses the plan's reps and sets");
        Check(planned.Log(60, 0, 3, 35) && planned.Sets[^1] == new LoggedSet(60, 0, WorkoutMoments.Failure, false, 35, Goal: new(60, 5)) && planned.WorkingDone == 1,
            "A failed lift keeps its time and no reps in reserve");
        // A plan's sets are all done, however tired the lifter is (owner, 20 Dec 2026: 22.5 kg x 6 at 1, 3, 3 and 1 in reserve ended at set 4).
        var tired = new WorkoutSession(exercise, 22.5, 30, started, new LiftEngine(TargetReps: 6, MaxSets: 6));
        while (tired.SkipWarmup()) { }
        foreach (var rir in new[] { 1, 3, 3, 1 }) tired.Log(22.5, 6, rir);
        Check(!tired.IsFinished && tired.WorkingDone == 4, "A planned exercise ended before its last set");
        Check(tired.Log(22.5, 3, 0) && !tired.IsFinished && tired.Target?.WeightKg < 22.5 && tired.Log(20, 6, 2) && tired.IsFinished,
            "A tired set lowers the weight and the plan ends with its last set");
        // Every set has its own colour: coming sets do not follow the current one, not even a warm-up, and a record counts once.
        var graded = new WorkoutSession(exercise, 80, 100, started, new LiftEngine(TargetReps: 5, MaxSets: 4));
        Check(graded.IsWarmup && LiftEstimates.SetIntensities(graded, 100, 90).SequenceEqual(["hard", "hard", "hard", "hard"]), "A warm-up recoloured the working sets");
        while (graded.SkipWarmup()) { }
        graded.Log(60, 2, 0);
        Check(graded.Target!.WeightKg < 78 && LiftEstimates.SetIntensities(graded, 100, 90).SequenceEqual(["moderate", "moderate", "hard", "hard"]),
            "Coming sets took the current set's colour: " + string.Join(",", LiftEstimates.SetIntensities(graded, 100, 90)));
        var first = new WorkoutSession(exercise, 95, 100, started, new LiftEngine(TargetReps: 1, MaxSets: 3));
        Check(LiftEstimates.SetIntensities(first, 100, 90).SequenceEqual(["pr", "heavy", "heavy"]), "One record coloured several sets");
        // The first workout of an exercise: a heavier set after the first working set is the record the workout celebrated (owner, 21 Dec 2026).
        var firstDay = SetOutcomes.Grade([new(12.5, 3, 4, true), new(15, 6, 1, false), new(17.5, 3, 0, false), new(17.5, 3, 0, false)], 0, null);
        Check(firstDay.Select(set => set.Outcome == SetOutcome.Record).SequenceEqual([false, false, true, false]), "A record in the first workout was missing from Past workouts");
        Check(LiftEstimates.WorkingIntensity(40, 100, 90) == "moderate", "A light working set was shown as a warm-up");
        var timed = FitnessRecords.Lift(new LiftLog(started, exercise, [new LoggedSet(60, 5, 1, false, 41, started.AddMinutes(3)), new LoggedSet(40, 6, 4, true)]));
        var read = new FitnessEntry("t", "lift", started.ToUnixTimeSeconds(), JsonSerializer.Deserialize<JsonElement>(timed.DataJson)).ToLiftLog();
        Check(read.Sets[0].Seconds == 41 && read.Sets[1].Seconds is null && !timed.DataJson.Contains("\"seconds\":null"), "Set times round-trip and stay out of untimed sets");
        Check(read.Sets[0].At == started.AddMinutes(3) && read.Sets[1].At is null && !timed.DataJson.Contains("\"at\":null"),
            "Each set keeps the time it was logged, so records are timestamped");
        Check(WorkoutMoments.RirChoice(2) == 1 && WorkoutMoments.RirChoice(4) == 3 && WorkoutMoments.RirChoice(7) == 5 && WorkoutMoments.RirChoice(0) == 0 && WorkoutMoments.RirChoice(-1) == WorkoutMoments.Failure,
            "RIR falls into Failed, 0, 1–2, 3–4 and 5+");
        var ladder = new LiftEngine(Weights: [20, 22.5, 25]);
        Check(ladder.Next(new(22.5, 8, WorkoutMoments.Failure), 40).WeightKg == 20, "Failure lowers the next set by at least one loadable step");
        Check(ladder.Next(new(20, 8, WorkoutMoments.Failure)).WeightKg == 20, "Failure at the lightest load stays there");
        var correctedFailure = new WorkoutSession(exercise, 22.5, 40, started, ladder);
        while (correctedFailure.SkipWarmup()) { }
        Check(correctedFailure.Log(22.5, 8, 2) && correctedFailure.Target?.WeightKg == 22.5
            && correctedFailure.Edit(0, 22.5, 8, WorkoutMoments.Failure) && correctedFailure.Target?.WeightKg == 20,
            "Correcting a completed set to Failed lowers the next target on the same ladder");
        Check(correctedFailure.Edit(0, 22.5, 0, 2) && correctedFailure.Sets[0].Rir == WorkoutMoments.Failure,
            "Correcting a set to zero completed reps locks its reserve to Failed");
        Check(new LiftEngine().Lighter(22.5) == 20 && new LiftEngine().Lighter(0) == 0, "Failure backs off one increment without adding weight to bodyweight work");
        Check(LiftEngine.EstimatedMax(new(22.5, 8, WorkoutMoments.Failure)) == LiftEngine.EstimatedMax(new(22.5, 8, 0)), "Failure contributes the completed reps and zero reserve to the estimate");
        var failedRep = Working(22.5);
        Check(failedRep.Log(22.5, 8, WorkoutMoments.Failure) && failedRep.Finish() && WorkoutRecents.Read(FitnessRecords.Lift(failedRep.Result()).ToEntry())?.Sets[0].Rir == WorkoutMoments.Failure,
            "A failed set survives session logging and history validation");
        Check(LiftProgression.Outcome(failedRep.Result(), 8) == (22.5, LiftProgression.Result.Held) && LiftRecords.Best([failedRep.Result()], exercise) is { Kg: 22.5, Reps: 8 },
            "A failed final attempt keeps completed reps for records and holds the weight for plan progression");
        var aim = new SetTarget(80, 8, 2);
        Check(WorkoutMoments.Of(aim, new(80, 8, 2), false, 120, 100) == WorkoutMoments.Moment.None, "A set done as planned below the heavy range is not celebrated");
        Check(WorkoutMoments.Of(aim, new(80, 10, 1), false, 120, 100) == WorkoutMoments.Moment.Beat, "More reps than planned is celebrated");
        Check(WorkoutMoments.Of(aim, new(100, 8, 2), false, 140, 97.5) == WorkoutMoments.Moment.Record, "Lifting more than the heaviest weight is a record");
        Check(WorkoutMoments.Of(new(85, 3, 0), new(85, 3, 0), false, 93, 90) != WorkoutMoments.Moment.Record, "More reps at a lighter weight is not a record (85 x 3 after 90 x 1)");
        Check(WorkoutMoments.Of(new(105, 2, 1), new(105, 2, 1), false, 118, 110) == WorkoutMoments.Moment.Heavy, "A heavy set done as planned is celebrated");
        Check(WorkoutMoments.Of(aim, new(80, 0, 0), false, 50, 50) == WorkoutMoments.Moment.None && WorkoutMoments.Of(aim, new(80, 12, 2), true, 50, 50) == WorkoutMoments.Moment.None,
            "Failed lifts and warm-ups are not celebrated");
        Check(ExerciseCatalog.All.All(item => ExerciseForm.Cues(item.Id).Count == 3), "Every exercise has three form cues");
        var photoAt = DateTimeOffset.FromUnixTimeSeconds(1796000123);
        Check(FitnessPhotos.Id("Bench press", photoAt) == FitnessPhotos.Id(" bench PRESS", photoAt.AddMilliseconds(400)) && FitnessPhotos.Id("Bench press", photoAt).Length == 32
            && FitnessPhotos.Id("Bench press", photoAt) != FitnessPhotos.Id("Bench press", photoAt.AddSeconds(1)), "A record photo id follows the exercise and the second it was logged");
        var photoFolder = Path.Combine(Path.GetTempPath(), "fh-photo-check-" + Guid.NewGuid().ToString("N"));
        try
        {
            var photos = new FitnessPhotos(photoFolder);
            byte[] jpeg = [0xFF, 0xD8, 0xFF, 0xE0, .. new byte[20], 0xFF, 0xD9];
            var id = FitnessPhotos.Id("Bench press", photoAt);
            photos.Keep(id, jpeg);
            var sent = new List<string>();
            var failed = !photos.UploadAsync((_, _) => throw new HttpRequestException()).GetAwaiter().GetResult();
            Check(failed && photos.Pending().SequenceEqual([id]), "A photo that could not be sent waits on the phone");
            Check(photos.UploadAsync((key, _) => { sent.Add(key); return Task.CompletedTask; }).GetAwaiter().GetResult() && sent.SequenceEqual([id])
                && photos.Pending().Count == 0 && photos.Read(id)!.SequenceEqual(jpeg), "A sent photo stays on the phone and leaves the queue");
            Check(!FitnessPhotos.IsJpeg([1, 2, 3]) && !FitnessPhotos.IsJpeg(new byte[FitnessPhotos.MaxBytes + 1]), "Only small JPEG photos are kept");
        }
        finally { try { Directory.Delete(photoFolder, true); } catch (IOException) { } }
        LoggedSet At(double kg, int reps, int minute, bool warmup = false) => new(kg, reps, 2, warmup, null, started.AddMinutes(minute));
        List<LiftLog> recordLogs =
        [
            new(started, "Bench press", [At(40, 10, 0, true), At(80, 5, 1), At(85, 3, 2), At(85, 4, 3), At(90, 0, 4)]),
            new(started.AddDays(3), "bench press ", [At(90, 1, 4320), At(85, 3, 4321), At(90, 2, 4322)]),
            new(started.AddDays(5), "Squat", [At(100, 5, 7200)]),
        ];
        var timeline = LiftRecords.Timeline(recordLogs, "Bench press");
        Check(timeline.Select(item => (item.Kg, item.Reps, item.BeatKg)).SequenceEqual([(80.0, 5, (double?)null), (85.0, 3, 80.0), (90.0, 1, 85.0)]),
            "The record timeline keeps each heavier weight; warm-ups, failed lifts and more reps at the same weight are left out");
        Check(LiftRecords.Best(recordLogs, "Bench press") is { Kg: 90, Reps: 2 } && LiftRecords.Best(recordLogs, "Deadlift") is null,
            "The best lift is the heaviest weight with the most reps done at it");
        var everything = LiftRecords.All(recordLogs, StringComparer.OrdinalIgnoreCase);
        Check(everything.Count >= ExerciseCatalog.All.Count && everything.Select(row => row.Name).SequenceEqual(everything.Select(row => row.Name).Order(StringComparer.OrdinalIgnoreCase))
            && everything.Count(row => row.Best is not null) == 2, "Records list every exercise once, in alphabetical order");
        foreach (var focus in new[] { "legs", "push", "pull", "upper", "arms", "core", "full", "cardio" })
            Check(StretchPlan.For(focus) is { Count: 6 } chosen && chosen.Distinct().Count() == 6, "Every day focus gets six different stretches");
        var holds = StretchPlan.Steps(StretchPlan.For("legs"));
        Check(holds.Count == 11 && holds[0] == new StretchStep(StretchPlan.All[0], "left", 1) && holds[1].Side == "right" && holds[^1] is { Side: null, Number: 6 },
            "Stretches with sides hold left then right; the count follows stretches, not holds");
        return checks;
    }
}
