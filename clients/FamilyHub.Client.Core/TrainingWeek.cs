namespace FamilyHub.Client.Core;

/// <summary>
/// The lifter's week as every Fitness screen reads it: this week's plan with today's weights, what they can lift, and the workout
/// to do today. <see cref="Changed"/> says the plan differs from the saved one, so the Lift screen stores it.
/// </summary>
public sealed record TrainingWeek(PlanWeek Week, bool Changed, Dictionary<string, double> Maxes, PlanContext? Context, int Recommended, int Index)
{
    /// <summary>The workout the plan gives for today, before the lifter chose another one. A rest day when nothing is due.</summary>
    public PlanDay RecommendedDay => Week.Days[Recommended];
    /// <summary>The plan day shown today: the one the lifter chose, else the recommended one.</summary>
    public PlanDay Day => Week.Days[Index];

    public static TrainingWeek Read(FitnessState state, IReadOnlyList<FitnessEntry> entries, DateTimeOffset now)
    {
        var today = DateOnly.FromDateTime(now.LocalDateTime);
        var maxes = LiftEstimates.Maxes(entries, state);
        var context = state.Choices?.Context.WithProgress(entries, state.AthleteOn(today).Age);
        // A new week is rebuilt from the exercises the lifter can do, what they lifted lately and estimates for the rest.
        var current = MusclePlan.Current(state, today, maxes, context);
        // Older plans can lack a weight, or have a carry planned in reps: those are filled in.
        var filled = current with { Days = current.Days.Select(day => day with { Items = day.Items.Select(item => MusclePlan.Filled(item, day.Type, maxes, context)).ToList() }).ToList() };
        var lifts = entries.Where(entry => entry.Kind == "lift").Select(WorkoutRecents.Read).OfType<LiftLog>().ToList();
        // A missed workout is made up on a rest day; otherwise the one started today, or the next one not trained this week.
        var training = PlanEngine.TrainingDay(filled.Days.Where(day => day.Type != DayType.Rest).Select(day => day.Day), lifts.Select(log => log.When), state.Target?.Start, today);
        var recommended = WorkoutDays.Suggest(filled, lifts, training, today);
        var index = state.DayFor(filled, lifts, training, today);
        // Today and the days after it take their weights from the sessions logged before them.
        var week = LiftProgression.Refresh(filled, index, lifts, context, now, maxes);
        var same = week.Days.SelectMany(day => day.Items).SequenceEqual(current.Days.SelectMany(day => day.Items));
        return new(same ? current : week, !same || !ReferenceEquals(current, state.Week), maxes, context, recommended, index);
    }
}

/// <summary>
/// One workout on the choice screen. Author is null for the lifter's own. Name is null for a day named after what it trains.
/// PlanDay is set for a day of this week's plan, Date for a past workout and Saved for one somebody made.
/// </summary>
public sealed record WorkoutChoice(string Key, PlanDay Day, string? Author = null, string? Name = null, int? PlanDay = null, DateOnly? Date = null, SavedWorkout? Saved = null, bool Trained = false)
{
    public const int PastWorkouts = 6;

    /// <summary>Everything the lifter can train today, each with their own weights and swaps: the week's days, the workouts they made, their latest others, then the family's.</summary>
    public static IReadOnlyList<WorkoutChoice> All(FitnessState state, IReadOnlyList<FitnessEntry> entries, TrainingWeek training, DateOnly today)
    {
        var choices = state.Choices!;
        var weekday = today.DayNumber - PlanEngine.MondayOf(today).DayNumber;
        var maxChecks = state.AthleteOn(today).MaxChecks;
        var lifts = entries.Where(entry => entry.Kind == "lift").ToList();
        var trained = WorkoutDays.Trained(training.Week, lifts.Select(WorkoutRecents.Read).OfType<LiftLog>(), today).Values.ToHashSet();
        PlanDay For(DayType type, IEnumerable<string> ids) => FamilyWorkoutDay.ForLifter(weekday, type, ids, choices, training.Maxes, training.Context, maxChecks);
        PlanDay Made(SavedWorkout workout) => workout.For(weekday, choices, training.Maxes, training.Context);

        var found = training.Week.Days.Where(day => day.Type != DayType.Rest && day.Items.Count > 0)
            .Select(day => new WorkoutChoice($"day-{day.Day}", day, PlanDay: day.Day, Trained: trained.Contains(day.Day))).ToList();
        found.AddRange(SavedWorkout.Read(entries).Where(workout => workout.Author is null).Select(workout => new WorkoutChoice("own-" + workout.Id, Made(workout), Name: workout.Name, Saved: workout)));
        // A long log repeats the same few workouts, so each list of exercises shows once, at its latest date.
        var known = found.Select(choice => Exercises(choice.Day)).ToHashSet();
        foreach (var day in WorkoutDays.Group(lifts).Where(day => day.Date < today).OrderByDescending(day => day.Date))
        {
            if (found.Count(choice => choice.Date is not null) == PastWorkouts) break;
            var past = For(DayType.Hypertrophy, day.Exercises.Select(item => item.Exercise?.Id).OfType<string>());
            if (past.Items.Count > 0 && known.Add(Exercises(past))) found.Add(new($"past-{day.Date:yyyyMMdd}", past, Date: day.Date));
        }
        found.AddRange(state.FamilyDays.Select((day, at) => new WorkoutChoice($"family-{at}", For(day.Type, day.Exercises), day.Author)));
        found.AddRange(state.FamilyWorkouts.Select(workout => new WorkoutChoice("shared-" + workout.Id, Made(workout), workout.Author, workout.Name, Saved: workout)));
        return found.Where(choice => choice.Day.Items.Count > 0).ToList();
    }

    static string Exercises(PlanDay day) => string.Join(',', day.Items.Select(item => item.Exercise).Order(StringComparer.Ordinal));
}

/// <summary>A workout being put together. WorkoutMemory keeps it on the device until it is saved.</summary>
public sealed class WorkoutDraft(SavedWorkout? saved = null)
{
    public SavedWorkout? Saved { get; } = saved;
    public string Name { get; set; } = saved?.Name ?? "";
    public bool Shared { get; set; } = saved?.Shared ?? false;
    public List<string> Exercises { get; } = saved?.Items.Select(item => item.Exercise).ToList() ?? [];

    /// <summary>Whether leaving would lose something: a new workout with a name or an exercise, or a saved one that differs now.</summary>
    public bool Changed => Saved is null ? Name.Trim().Length > 0 || Exercises.Count > 0
        : Name.Trim() != Saved.Name || Shared != Saved.Shared || !Exercises.SequenceEqual(Saved.Items.Select(item => item.Exercise));

    public bool Full => Exercises.Count >= SavedWorkout.MostExercises;

    /// <summary>Adds the exercise at the end or takes it out; false when the workout is full.</summary>
    public bool Toggle(string exercise)
    {
        if (Exercises.Remove(exercise)) return true;
        if (Full) return false;
        Exercises.Add(exercise);
        return true;
    }

    /// <summary>The workout to keep. An exercise that was already in it keeps its sets and reps; a new one gets the usual ones.</summary>
    public SavedWorkout Workout(IReadOnlyDictionary<string, double> maxes, PlanContext? context)
    {
        var items = Exercises.Select(id => Saved?.Items.FirstOrDefault(item => item.Exercise == id) ?? Usual(ExerciseCatalog.Find(id)!, maxes, context)).ToList();
        return new(Saved?.Id ?? PendingFitness.NewId(), Name.Trim(), items, Shared);
    }

    static SavedExercise Usual(Exercise exercise, IReadOnlyDictionary<string, double> maxes, PlanContext? context)
    {
        var item = PlanEngine.Item(exercise, DayType.Hypertrophy, maxes, context);
        return new(exercise.Id, item.Sets, item.Reps == 0 ? 8 : item.Reps);
    }
}
