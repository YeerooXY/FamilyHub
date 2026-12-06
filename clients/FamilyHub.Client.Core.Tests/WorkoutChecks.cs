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
        Check(!session.Log(double.NaN, 8, 2) && !session.Log(27.5, 101, 2) && !session.Log(27.5, 8, 6)
            && session.Sets.Count == 1, "Out-of-range set data does not advance the session");
        Check(session.Log(27.5, 8, 0) && session.Target?.WeightKg == 25, "Zero reserve reduces the next load");
        Check(session.Log(25, 5, 0) && session.IsFinished && session.Target is null, "A performance drop ends the exercise");
        Check(!session.Log(25, 8, 2), "A finished exercise cannot log another set");
        var record = FitnessRecords.Lift(session.Result("Bench two"));
        using var data = JsonDocument.Parse(record.DataJson);
        var saved = WorkoutRecents.Read(new FitnessEntry(record.Id, record.Kind, record.At, data.RootElement));
        Check(record.At == started.ToUnixTimeSeconds() && saved?.Note == "Bench two" &&
            saved.Sets.SequenceEqual([new LoggedSet(15, 6, 3, true), new(27.5, 8, 0, false), new(25, 5, 0, false)]),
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
        return checks;
    }
}
