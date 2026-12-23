using System.Text.Json;
using FamilyHub.Client.Core;

static class WorkoutChoiceChecks
{
    internal static int Run()
    {
        var checks = 0;
        void Check(bool condition, string message) { checks++; if (!condition) throw new InvalidOperationException(message); }

        var now = new DateTimeOffset(2026, 12, 16, 18, 0, 0, DateTimeOffset.Now.Offset);
        var today = DateOnly.FromDateTime(now.LocalDateTime);
        string[] owned = ["dumbbell", "bench"];
        var exercises = MuscleGroups.All.ToDictionary(group => group, group => (IReadOnlyList<string>)ExerciseCatalog.Available(group, owned).Select(exercise => exercise.Id).ToList());
        FitnessState State() => new()
        {
            Person = new(today.AddYears(-30), "male", 180), Target = new("strength", today.AddDays(-30), today.AddDays(60), 80, null),
            Choices = new([0, 2, 4], exercises, [], owned, null, new Dictionary<string, int> { ["push"] = 2, ["pull"] = 2, ["squat"] = 2 })
        };
        var state = State();
        FitnessEntry Lift(string name, int ago) => FitnessRecords.Lift(new LiftLog(now.AddDays(-ago), name, [new LoggedSet(20, 8, 2, false)])).ToEntry();
        var mine = new SavedWorkout(PendingFitness.NewId(), "Garage day", [new("goblet-squat", 5, 6), new("dumbbell-press", 4, 12)]);
        List<FitnessEntry> entries = [mine.Entry(now).ToEntry(), Lift("Goblet squat", 9), Lift("Goblet squat", 16), Lift("Goblet squat", 23)];
        var shared = new SavedWorkout(PendingFitness.NewId(), "Leg press day", [new("leg-press", 3, 10)], true).Entry(now).ToEntry() with { Author = "june" };
        var days = new FitnessEntry("june-plan", "family-days", 1, JsonSerializer.SerializeToElement(new { days = new[] { new { day = 2, type = "hypertrophy", exercises = new[] { "squat", "lunge" } } } })) { Author = "june" };
        state.ApplyFamily([shared, days], true);

        var training = TrainingWeek.Read(state, entries, now);
        Check(training.Week.Days.Count == 7 && training.Changed && training.Index == training.Recommended && training.RecommendedDay.Type != DayType.Rest, "Without a saved week a new one is made");
        state.Week = training.Week;
        Check(!TrainingWeek.Read(state, entries, now).Changed, "A saved week reads the same again");
        var other = training.Week.Days.First(day => day.Type != DayType.Rest && day.Day != training.Recommended).Day;
        state.Picked = (today, other);
        var picked = TrainingWeek.Read(state, entries, now);
        Check(picked.Index == other && picked.Recommended == training.Recommended, "Another day chosen for today leaves the recommended one as it is");

        var all = WorkoutChoice.All(state, entries, training, today);
        Check(all.Count(choice => choice.PlanDay is not null) == 3 && all.Select(choice => choice.Key).Distinct().Count() == all.Count, "The week's workouts are offered, each choice with its own key");
        var garage = all.Single(choice => choice.Name == "Garage day");
        Check(garage is { Author: null, Saved: not null } && garage.Day.Items is [{ Sets: 5 }, { Sets: 4 }] && garage.Day.Items.All(item => item.Kg > 0), "A made workout keeps its sets and gets the lifter's weights");
        Check(all.Count(choice => choice.Date is not null) == 1 && all.Single(choice => choice.Date is not null).Date == today.AddDays(-9), "A repeated past workout shows once, at its latest date");
        var june = all.Where(choice => choice.Author == "june").ToList();
        Check(june.Count == 2 && june.SelectMany(choice => choice.Day.Items).All(item => ExerciseCatalog.Find(item.Exercise)!.Possible(owned)) && june.SelectMany(choice => choice.Day.Items).Any(item => item.InsteadOf is not null),
            "The family's workouts come with swaps for what the lifter does not have");

        var draft = new WorkoutDraft(mine) { Name = " Garage 2 " };
        Check(draft.Toggle("lunge") && draft.Toggle("dumbbell-press") && draft.Exercises.SequenceEqual(["goblet-squat", "lunge"]), "A tap adds an exercise or takes it out");
        var edited = draft.Workout(training.Maxes, training.Context);
        Check(edited.Id == mine.Id && edited.Name == "Garage 2" && edited.Items[0] == mine.Items[0] && edited.Items[1] is { Exercise: "lunge", Sets: > 0, Reps: > 0 }, "Editing keeps the sets already there");
        var full = new WorkoutDraft();
        foreach (var exercise in ExerciseCatalog.All.Take(SavedWorkout.MostExercises)) full.Toggle(exercise.Id);
        Check(full.Full && !full.Toggle(ExerciseCatalog.All[20].Id) && full.Toggle(ExerciseCatalog.All[0].Id) && !full.Full, "A full workout takes no more until one is taken out");

        // What was under way comes back after the app closed: today's workout, a new one and changes to a saved one.
        var file = Path.Combine(Path.GetTempPath(), $"workout-memory-{Guid.NewGuid():N}.json");
        try
        {
            var memory = WorkoutMemory.Load(file, today);
            Check(memory.Unfinished is null && !memory.Resume().Changed, "Nothing kept opens an empty workout");
            var fresh = memory.Resume(); fresh.Name = "Legs"; fresh.Toggle("lunge"); memory.Write();
            memory.Edit(mine).Toggle("lunge");
            var chosen = State(); chosen.TodayChanged = () => memory.Remember(chosen); chosen.OtherDay = (today, "Garage day", garage.Day with { Strong = true });
            var back = WorkoutMemory.Load(file, today); var again = State(); back.Restore(again);
            Check(again.OtherDay is { Label: "Garage day", Day.Strong: true } kept && kept.Day.Items.SequenceEqual(garage.Day.Items), "Today's workout comes back with its changes");
            Check(back.Resume() is { Saved.Id: var id } last && id == mine.Id && last.Exercises.SequenceEqual(["goblet-squat", "dumbbell-press", "lunge"]), "The draft worked on last opens first");
            back.Drop(back.Resume());
            Check(back.Resume() is { Saved: null, Name: "Legs" } other2 && other2.Exercises.SequenceEqual(["lunge"]), "Dropping it leaves the other one");
            Check(back.Edit(mine) is { Changed: false }, "Dropped changes leave the saved workout as it was");
            back.Drop(back.Resume());
            Check(WorkoutMemory.Load(file, today.AddDays(1)) is { OtherDay: null, Picked: null, Unfinished: null }, "Tomorrow starts with the plan again");
            chosen.OtherDay = null; chosen.Picked = (today, 2);
            Check(WorkoutMemory.Load(file, today).Picked == (today, 2), "A picked day of the plan is kept too");
            File.WriteAllText(file, "{broken");
            Check(WorkoutMemory.Load(file, today).Unfinished is null, "A damaged file starts empty");
        }
        finally { File.Delete(file); }
        return checks;
    }
}
