namespace FamilyHub.Client.Core;

/// <summary>
/// Chooses the exercises of a lift day. Each muscle group fills its slots in order: big lifts first, then what the day still
/// misses. The choice holds for a block of four weeks, so a lift comes back often enough to get stronger at it, and then moves on
/// (owner, 22 Dec 2026: 60 to 90 different exercises in 12 weeks left nothing to progress on). The goal decides the extras.
/// </summary>
internal static class PlanPicks
{
    /// <summary>Weeks a lifter keeps the same exercises. The max check in a block's last week tests what it trained.</summary>
    public const int BlockWeeks = 4;

    /// <summary>One place in a day: which exercises may take it, whether a big lift comes first, and whether it may stay empty, and whether a starred exercise of the group takes it whatever it asks for.</summary>
    sealed record Slot(Func<Exercise, bool> Wants, bool Compound = false, bool Optional = false, bool AnyStarred = false);

    /// <param name="pool">Every exercise of the group that suits the lifter.</param>
    /// <param name="fits">Whether a loadable weight suits the lifter's strength.</param>
    /// <param name="hinge">Whether the lifter has a deadlift or another hinge for the back.</param>
    /// <param name="used">Exercises other days of the week have; the picks are added.</param>
    public static List<Exercise> For(string group, string[] day, int dayIndex, int week, string goal, List<Exercise> pool, Func<Exercise, bool> fits,
        HashSet<string> used, PlanContext? context, bool hinge)
    {
        var offset = week / BlockWeeks + dayIndex;
        var allowed = pool.Where(fits).ToList() is { Count: > 0 } fitting ? fitting : pool;
        var picks = new List<Exercise>();
        // Where there is a weight for the calves, their own body weight is no longer enough.
        var weights = allowed.Any(exercise => exercise is { Category: "calves", Weighted: true });
        foreach (var slot in Slots(group, day, dayIndex, week, goal, weights, category => allowed.Any(exercise => exercise.Category == category), hinge))
        {
            var at = offset + picks.Count;
            bool Free(Exercise exercise) => picks.All(taken => taken.Id != exercise.Id);
            bool Fresh(Exercise exercise) => Free(exercise) && !used.Contains(exercise.Id);
            // A second pick from the group works another region (upper chest after a flat press, rows after a pull-up).
            var regions = picks.Select(ExerciseRegions.Of).ToHashSet();
            bool New(Exercise exercise) => !regions.Contains(ExerciseRegions.Of(exercise));
            // The turn counts over everything that could take the slot, so one exercise dropping out does not move the others.
            Exercise? First(Func<Exercise, bool> of, Func<Exercise, bool> may)
            {
                var turn = pool.Where(of).ToList();
                return Enumerable.Range(0, turn.Count).Select(step => turn[(at + step) % turn.Count]).FirstOrDefault(exercise => allowed.Contains(exercise) && may(exercise));
            }
            bool Big(Exercise exercise) => slot.Wants(exercise) && exercise.Compound && !exercise.Conditioning;
            bool Starred(Exercise exercise) => (slot.AnyStarred || slot.Wants(exercise)) && context?.Favourite(exercise) == true;
            var pick = First(Starred, exercise => Fresh(exercise) && New(exercise)) ?? First(Starred, Fresh);
            if (slot.Compound) pick ??= First(Big, exercise => Fresh(exercise) && New(exercise)) ?? First(Big, Fresh);
            pick ??= First(slot.Wants, exercise => Fresh(exercise) && New(exercise)) ?? First(slot.Wants, Fresh);
            if (slot.Compound) pick ??= First(Big, exercise => Free(exercise) && New(exercise));
            pick ??= First(slot.Wants, exercise => Free(exercise) && New(exercise)) ?? First(slot.Wants, Free);
            if (pick is null && !slot.Optional) pick = First(_ => true, exercise => Fresh(exercise) && New(exercise)) ?? First(_ => true, Fresh) ?? First(_ => true, Free);
            if (pick is not null) picks.Add(pick);
        }
        used.UnionWith(picks.Select(exercise => exercise.Id));
        return picks;
    }

    static IEnumerable<Slot> Slots(string group, string[] day, int dayIndex, int week, string goal, bool weights, Func<string, bool> has, bool hinge)
    {
        // Changes with every upper-body day.
        var turn = week + dayIndex / 2;
        var block = week / BlockWeeks;
        bool push = day.Contains("chest"), pull = day.Contains("back"), full = push && day.Contains("legs");
        // One of several full-body days in the week: one lift for the chest and one for the back, since the other days have more.
        var shared = full && !PlanEngine.OnlyDay(day);
        static bool Any(Exercise exercise) => true;
        switch (group)
        {
            case "back" when shared:
                // The week's days share the back: a row, a pull from above, and with three days a deadlift on the day it leads.
                var kind = dayIndex switch { 1 when has("vertical") => "vertical", 2 when hinge => "hinge", _ => "row" };
                yield return new(exercise => exercise.Category == kind && (exercise.Weighted || kind != "hinge"), Compound: true, AnyStarred: true);
                break;
            case "chest" or "back":
                // A back day always rows or pulls from above; deadlifts and shrugs come second.
                yield return new(exercise => group == "chest" || exercise.Category is "row" or "vertical", Compound: true, AnyStarred: true);
                if (shared) break;
                // Strength asks for a second big lift; the other goals take turns with smaller work.
                yield return goal == "strength" || block % 2 == 0 ? new(Any, Compound: true) : new(exercise => exercise is { Compound: false, Weighted: true });
                break;
            case "legs":
                // Every leg day trains the front and the back of the legs, and the calves when there is time.
                yield return new(exercise => exercise.Category == "quads", Compound: true);
                // The deadlift already worked the back of the legs.
                if (shared && hinge && day[0] == "back") break;
                yield return new(exercise => exercise.Category is "hamstrings" or "glutes", Compound: goal == "strength" || block % 2 == 0);
                if (!full || shared && !day.Contains("arms")) yield return new(exercise => exercise.Category == "calves" && (exercise.Weighted || !weights), Optional: true);
                break;
            case "shoulders":
                static bool Press(Exercise exercise) => exercise.Category == "press";
                static bool Raise(Exercise exercise) => ExerciseRegions.Of(exercise) != "front-delts";
                // A push day has time for both. An upper-body day takes turns: its chest presses already work the front.
                if (!pull) { yield return new(Press, Compound: true); yield return new(Raise, Optional: true); }
                else if (shared) yield return dayIndex == 0 ? new(Press, Compound: true) : new(Raise);
                else yield return !full && turn % 2 == 1 ? new(Raise) : new(Press, Compound: true);
                break;
            case "arms":
                // Triceps after pressing and biceps after pulling, which have already warmed them up; a day with both takes turns.
                var triceps = push && !pull || push == pull && turn % 2 == 0;
                // Rows and pull-ups train the grip, so the forearms get their own exercise only in a pull day's fourth week.
                var main = triceps ? "triceps" : pull && !push && week % BlockWeeks == BlockWeeks - 1 ? "forearms" : "biceps";
                yield return new(exercise => exercise.Category == main);
                // Building muscle takes a second arm exercise: the other side on a day with both, else more of the same side.
                if (goal == "bulk") yield return new(exercise => push && pull ? exercise.Category == (triceps ? "biceps" : "triceps") : exercise.Category == "triceps" == triceps, Optional: true);
                break;
            default:
                yield return new(Any);
                // Losing weight adds a finisher that keeps the heart rate up.
                if (goal == "lose") yield return new(exercise => exercise.Conditioning, Optional: true);
                break;
        }
    }

    /// <summary>
    /// Rows on the floor or at a door frame stand in where the lifter has nothing to row with, also for a setup saved before they
    /// existed. With a barbell, dumbbells, a cable or bands they give way to the real thing.
    /// </summary>
    public static List<Exercise> WithRows(List<Exercise> back, PlanContext? context)
    {
        if (context is null) return back;
        static bool Floor(Exercise exercise) => exercise.Category == "row" && exercise.Required.Count == 0;
        var others = back.Where(exercise => !Floor(exercise)).ToList();
        return others.Any(exercise => exercise.Category == "row") ? others
            : ExerciseCatalog.In("back").Where(Floor).Concat(others).OrderByDescending(exercise => exercise.Compound).ToList();
    }

    /// <summary>
    /// The sets a goal asks for: one more on a building-muscle day's first lifts, one fewer when keeping what is there, which takes
    /// far less work than gaining it. A max check stays as it is.
    /// </summary>
    public static PlanItem ForGoal(PlanItem item, Exercise exercise, DayType type, string goal) => goal switch
    {
        "bulk" when type == DayType.Hypertrophy && exercise.Compound && !exercise.Hold => item with { Sets = item.Sets + 1 },
        "maintain" when type is DayType.Hypertrophy or DayType.Strength && item.Sets > 3 => item with { Sets = item.Sets - 1 },
        _ => item
    };
}
