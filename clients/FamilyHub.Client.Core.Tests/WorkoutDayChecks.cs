using System.Text.Json;
using FamilyHub.Client.Core;

/// <summary>Planned against done for each set, corrected sets, and past workouts grouped by day.</summary>
internal static class WorkoutDayChecks
{
    public static int Run()
    {
        var checks = 0;
        void Check(bool condition, string message)
        {
            if (!condition) throw new Exception(message);
            checks++;
        }

        LoggedSet Set(double kg, int reps, double goalKg = 60, int goalReps = 8, int? most = null) => new(kg, reps, 1, false, Goal: new(goalKg, goalReps, most));
        Check(SetOutcomes.Of(new(60, 8, 1, false)) == SetOutcome.None, "A set without a plan has nothing to compare with");
        Check(SetOutcomes.Of(Set(60, 8)) == SetOutcome.Met && SetOutcomes.Of(Set(60, 7)) == SetOutcome.Less && SetOutcomes.Of(Set(60, 9)) == SetOutcome.More
            && SetOutcomes.Of(Set(62.5, 8)) == SetOutcome.More && SetOutcomes.Of(Set(57.5, 8)) == SetOutcome.Less && SetOutcomes.Of(Set(60, 0)) == SetOutcome.Less, "A set is less, as planned or more");
        Check(SetOutcomes.Of(Set(60, 10, most: 10)) == SetOutcome.Met && SetOutcomes.Of(Set(60, 11, most: 10)) == SetOutcome.More, "Reps inside a planned range are as planned");
        Check(SetOutcomes.Of(Set(70, 5)) == SetOutcome.More && SetOutcomes.Of(Set(62.5, 7)) == SetOutcome.Met && SetOutcomes.Of(Set(62.5, 3)) == SetOutcome.Less, "Heavier for fewer reps goes by the estimated max");
        Check(SetOutcomes.Of(Set(0, 9, 0)) == SetOutcome.More && SetOutcomes.Of(Set(0, 8, 0)) == SetOutcome.Met, "Bodyweight sets compare reps");

        var started = new DateTimeOffset(2026, 12, 14, 18, 0, 0, DateTimeOffset.Now.Offset);
        var session = new WorkoutSession("Bench press", 80, 100, started, new LiftEngine(TargetReps: 5, MaxSets: 3));
        Check(!session.Edit(0, 60, 5, 1), "Only a logged set can be corrected");
        while (session.IsWarmup) session.Log(session.Target!.WeightKg, session.Target.Reps, 4);
        var first = session.Sets.Count;
        session.Log(80, 3, 0, 30, started.AddMinutes(9));
        Check(session.Sets[0].Goal is { } warm && warm.Kg == session.Warmups[0].WeightKg && session.Sets[first].Goal == new SetGoal(80, 5) && session.Target!.WeightKg < 80, "Each set keeps what was planned for it");
        Check(session.Edit(first, 80, 5, 2) && session.Target!.WeightKg == 80 && session.Sets[first] == new LoggedSet(80, 5, 2, false, 30, started.AddMinutes(9), new(80, 5)), "Correcting the last set changes the next target and keeps its time");
        session.Log(80, 5, 2);
        session.Log(80, 5, 1);
        Check(session.IsFinished && session.Edit(first + 2, 85, 5, 1) && session.IsFinished && session.Result().Sets[^1].Kg == 85 && !session.Edit(first, 501, 5, 1), "A finished exercise can still be corrected");

        var log = session.Result() with { Day = "push" };
        var saved = FitnessRecords.Lift(log);
        var back = WorkoutRecents.Read(new FitnessEntry(saved.Id, "lift", saved.At, JsonSerializer.Deserialize<JsonElement>(saved.DataJson)))!;
        Check(back.Day == "push" && back.Sets[first].Goal == new SetGoal(80, 5), "The plan and the workout's name are saved with the lift");
        Check(!FitnessRecords.Lift(new(started, "Bench press", [new(60, 5, 1, false)])).DataJson.Contains("goal"), "A set without a plan saves none");

        var entries = new List<FitnessEntry>();
        void Add(int day, int minute, string exercise, string? name, params LoggedSet[] sets)
        {
            var lift = FitnessRecords.Lift(new LiftLog(started.AddDays(day).AddMinutes(minute), exercise, sets, Day: name));
            entries.Add(new(lift.Id, "lift", lift.At, JsonSerializer.Deserialize<JsonElement>(lift.DataJson)));
        }
        Add(0, 0, "Bench press", "push", new(40, 8, 4, true), Set(60, 8), Set(60, 9));
        Add(0, 20, "Lateral raise", "push", new LoggedSet(10, 12, 1, false));
        Add(2, 0, "Barbell squat", null, new LoggedSet(80, 5, 2, false, 40, started.AddDays(2)), new LoggedSet(80, 5, 1, false, 40, started.AddDays(2).AddMinutes(30)));
        Add(7, 0, "Bench press", "push", Set(62.5, 8), Set(62.5, 4), Set(62.5, 8));
        entries.Add(new("w", "weighin", started.AddDays(1).ToUnixTimeSeconds(), JsonSerializer.Deserialize<JsonElement>("{\"kg\":80}")));
        var days = WorkoutDays.Group(entries);
        Check(days.Select(day => day.Focus).SequenceEqual(["push", "legs", "push"]) && days[2].Exercises.Select(item => item.Log.Exercise).SequenceEqual(["Bench press", "Lateral raise"]), "Workouts are grouped by day, newest first, without weigh-ins");
        Check(days[0].Exercises[0].Sets.Select(set => set.Outcome).SequenceEqual([SetOutcome.Record, SetOutcome.Less, SetOutcome.More]) && days[0].HasRecord && !days[2].HasRecord, "A heavier weight is one record and the first session none");
        Check(days[2].Exercises[0].Sets[0].Intensity == "warmup" && days[2].Sets == 3 && days[2].VolumeKg == 1140 && days[1].Minutes == 31 && days[2].Minutes is null, "A day adds up its working sets, weight and time");
        var date = DateOnly.FromDateTime(started.AddDays(9).LocalDateTime);
        Check(WorkoutDays.Previous(days, "push", days[0].Date) == days[2] && WorkoutDays.Previous(days, "pull", date) is null, "The last workout of the same kind is found");
        Check(WorkoutDays.Change(new("bench-press", 4, 8, 65, 90), days, date) == new PlanChange(false, 2.5, 0, 1) && WorkoutDays.Change(new("pull-up", 3, 8, 0, 90), days, date).New, "The plan shows what changed since the last time");

        // Out of order: Wednesday's pull day done on Monday, so Wednesday offers Monday's push day.
        var monday = PlanEngine.MondayOf(DateOnly.FromDateTime(started.LocalDateTime));
        var at = new DateTimeOffset(monday.ToDateTime(new TimeOnly(18, 0)));
        var week = new PlanWeek(monday, [
            new PlanDay(0, DayType.Hypertrophy, [new("bench-press", 3, 8, 60, 90), new("overhead-press", 3, 8, 30, 90)]), new PlanDay(1, DayType.Rest, []),
            new PlanDay(2, DayType.Hypertrophy, [new("pull-up", 3, 8, 0, 90), new("barbell-row", 3, 8, 40, 90)]), new PlanDay(3, DayType.Rest, []),
            new PlanDay(4, DayType.Hypertrophy, [new("deadlift", 3, 5, 80, 120)])]);
        var pulled = new List<LiftLog> { new(at, "Pull-up", [new(0, 8, 1, false)]), new(at, "Barbell row", [new(40, 8, 1, false)]) };
        Check(WorkoutDays.Trained(week, pulled, monday.AddDays(2)).SequenceEqual([new KeyValuePair<DateOnly, int>(monday, 2)]), "A workout done on another day is matched by its exercises");
        Check(WorkoutDays.Suggest(week, pulled, 2, monday.AddDays(2)) == 0 && WorkoutDays.Suggest(week, pulled, 4, monday.AddDays(4)) == 4, "A day already trained offers the first one left");
        var today = new List<LiftLog>(pulled) { new(at.AddDays(2), "Deadlift", [new(80, 5, 1, false)]) };
        Check(WorkoutDays.Suggest(week, today, 0, monday.AddDays(2)) == 4, "The workout started today stays after reopening");
        return checks;
    }
}
