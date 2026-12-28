namespace FamilyHub.Client.Core;

/// <summary>Puts exercises for a muscle into this week's plan. Days count from 0 (Monday), as in <see cref="PlanDay"/>.</summary>
public static class MusclePlan
{
    /// <summary>
    /// This week's saved plan, or a new one from the setup when the saved plan is from another week. A saved day with a max check
    /// is planned anew for someone the age rule spares it (under 18, from 50). An exercise the lifter cannot do, or that does not suit them, is swapped.
    /// </summary>
    public static PlanWeek Current(FitnessState state, DateOnly today, IReadOnlyDictionary<string, double> maxes, PlanContext? context)
    {
        var monday = PlanEngine.MondayOf(today);
        var maxChecks = state.AthleteOn(today).MaxChecks;
        var choices = state.Choices!;
        if (state.Week is not { } saved || saved.Monday != monday)
            return PlanEngine.Build(monday, choices.Days, choices.Exercises, state.Target!.Type, maxes, context: context, maxChecks: maxChecks);
        // Until 28 December 2026 a max check was a whole day of single reps: such a day becomes this week's normal one.
        bool Replaced(PlanDay day) => day.Type == DayType.Max || !maxChecks && day.Items.Any(item => item.MaxCheck);
        if (saved.Days.Any(Replaced))
        {
            var built = PlanEngine.Build(monday, choices.Days, choices.Exercises, state.Target!.Type, maxes, context: context, maxChecks: maxChecks);
            saved = saved with { Days = saved.Days.Select(day => Replaced(day) && built.Days.First(other => other.Day == day.Day) is { Type: not DayType.Rest } other ? other with { Light = day.Light } : day).ToList() };
        }
        if (context is null) return saved;
        var updated = saved.Days.Select(day =>
        {
            if (day.Type == DayType.Rest) return day;
            var planned = day.Items.ToDictionary(item => item.Exercise);
            var items = FamilyWorkoutDay.Fitted(day.Items.Select(item => item.Exercise), choices, context,
                    exercise => planned.TryGetValue(exercise.Id, out var kept) ? kept : PlanEngine.Item(exercise, day.Type, maxes, context))
                .Select(item => ExerciseCatalog.Find(item.Exercise) is { Weighted: true } exercise && item.Kg > 0 && !context.LadderFor(exercise).Weights.Contains(item.Kg)
                    ? PlanEngine.Item(exercise, item.MaxCheck ? DayType.Max : day.Type, maxes, context) with { Sets = item.Sets, InsteadOf = item.InsteadOf } : item).ToList();
            if (items.Count == 0)
                return PlanEngine.Build(monday, choices.Days, choices.Exercises, state.Target!.Type, maxes, context: context, maxChecks: maxChecks).Days.First(item => item.Day == day.Day);
            return items.SequenceEqual(day.Items) ? day : day with { Items = items };
        }).ToList();
        return updated.SequenceEqual(saved.Days) ? saved : saved with { Days = updated };
    }

    /// <summary>
    /// A planned exercise with what its saved plan lacks: a weight from the estimates (plans from before they existed), or seconds
    /// for a carry or jump rope that was planned in reps before 22 December 2026. The same item when nothing is missing.
    /// </summary>
    public static PlanItem Filled(PlanItem item, DayType type, IReadOnlyDictionary<string, double> maxes, PlanContext? context)
    {
        if (ExerciseCatalog.Find(item.Exercise) is not { } exercise) return item;
        var inReps = exercise.OnceCounted && item.Reps < TimedSets.Seconds(exercise);
        if (!inReps && (item.Kg > 0 || !exercise.Weighted || !maxes.ContainsKey(exercise.Id))) return item;
        var fresh = PlanEngine.Item(exercise, type, maxes, context);
        if (inReps) return item with { Reps = TimedSets.Seconds(exercise), Kg = !exercise.Weighted ? 0 : item.Kg > 0 ? item.Kg : fresh.Kg };
        return fresh with { Sets = item.Sets, RestSeconds = item.RestSeconds, RestBeforeStrong = item.RestBeforeStrong };
    }

    /// <summary>Exercises for a muscle that the lifter can do, scored lifts first.</summary>
    public static IReadOnlyList<Exercise> Suggested(string muscle, PlanContext? context, IReadOnlyCollection<string> picked, int limit = 3) =>
        MuscleMap.Suggestions(muscle, context?.Owned, limit, Fits(context, picked));

    /// <summary>The lift that measures a muscle best, of those the lifter can do.</summary>
    public static Exercise? Test(string muscle, PlanContext? context, IReadOnlyCollection<string> picked) =>
        MuscleMap.TestFor(muscle, context?.Owned, Fits(context, picked));

    // As in the plan: counted weights must allow the exercise, a progression offers only the variant at the lifter's level and a
    // weight machine must be ticked in setup.
    static Func<Exercise, bool>? Fits(PlanContext? context, IReadOnlyCollection<string> picked) => context is null ? null : exercise =>
        context.Offers(exercise) && (!exercise.Required.Contains("machine") || picked.Contains(exercise.Id))
        && (exercise.Chain is not { } chain || ExerciseFit.Variant(chain, context)?.Id == exercise.Id);

    /// <summary>The day, today or later this week, that already has the exercise.</summary>
    public static PlanDay? Planned(PlanWeek week, int today, string exercise) =>
        week.Days.FirstOrDefault(day => day.Day >= today && day.Items.Any(item => item.Exercise == exercise));

    /// <summary>
    /// The day a new exercise goes to: the next workout with room, where a max check takes big lifts only. With no workout left
    /// this week it is today; null when every workout left is full.
    /// </summary>
    public static int? DayFor(PlanWeek week, int today, Exercise exercise)
    {
        var left = week.Days.Where(day => day.Day >= today && day.Type != DayType.Rest).ToList();
        return left.Count == 0 ? today
            : left.FirstOrDefault(day => day.Items.Count < PlanEngine.MaxItems(day.Type) && (day.Type != DayType.Max || exercise.HasMax))?.Day;
    }

    /// <summary>
    /// The week with the exercise on that day, last or <paramref name="first"/>. One already there keeps its sets, and its place
    /// unless it goes first. A rest day becomes a hypertrophy day.
    /// </summary>
    public static PlanWeek Add(PlanWeek week, int at, Exercise exercise, IReadOnlyDictionary<string, double> maxes, PlanContext? context, bool first = false) =>
        Change(week, at, day =>
        {
            if (day.Items.FirstOrDefault(item => item.Exercise == exercise.Id) is { } present)
                return first ? day with { Items = [present, .. day.Items.Where(item => item != present)] } : day;
            var type = day.Type == DayType.Rest ? DayType.Hypertrophy : day.Type;
            // A single heavy rep is for big lifts; a small one on a max check gets normal sets.
            var item = PlanEngine.Item(exercise, type == DayType.Max && !exercise.HasMax ? DayType.Hypertrophy : type, maxes, context);
            return day with { Type = type, Items = first ? [item, .. day.Items] : [.. day.Items, item] };
        });

    /// <summary>The week without the exercise on that day. A day left empty is a rest day, as when the plan is built.</summary>
    public static PlanWeek Remove(PlanWeek week, int at, string exercise) => Change(week, at, day =>
    {
        var items = day.Items.Where(item => item.Exercise != exercise).ToList();
        return day with { Type = items.Count == 0 ? DayType.Rest : day.Type, Items = items };
    });

    static PlanWeek Change(PlanWeek week, int at, Func<PlanDay, PlanDay> change) =>
        week with { Days = week.Days.Select(day => day.Day == at ? change(day) : day).ToList() };
}
