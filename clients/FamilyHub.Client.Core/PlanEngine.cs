namespace FamilyHub.Client.Core;

public enum DayType { Hypertrophy, Strength, Max, Rest }

/// <summary>One exercise in a day: sets x reps at a weight (0 means the lifter finds a first weight), with rest between sets.</summary>
public sealed record PlanItem(string Exercise, int Sets, int Reps, double Kg, int RestSeconds);

/// <summary>One day of the week (0 Monday to 6 Sunday).</summary>
public sealed record PlanDay(int Day, DayType Type, IReadOnlyList<PlanItem> Items)
{
    public string TypeName => Type.ToString().ToLowerInvariant();
}

public sealed record PlanWeek(DateOnly Monday, IReadOnlyList<PlanDay> Days);

/// <summary>
/// Builds a training week from the lift days, the exercises the lifter can do and the goal. The split follows the number of
/// days (full body, upper and lower, push pull legs). Day types rotate with the week number: hypertrophy by default,
/// strength days mixed in, and a max-strength check on the first lift day every fourth week. Exercises rotate so the same
/// ones are not repeated every week. Weights come from the estimated max per exercise through <see cref="LiftEngine"/>.
/// </summary>
public static class PlanEngine
{
    private static readonly string[][] Full = [["chest", "back", "legs", "shoulders", "core"]];
    private static readonly string[][] Upper = [["chest", "back", "shoulders", "arms"], ["legs", "core"]];
    private static readonly string[][] Push = [["chest", "shoulders", "arms"], ["back", "arms", "core"], ["legs", "core"]];

    public static IReadOnlyList<string[]> Split(int days) => days switch
    {
        1 => Full,
        2 => Upper,
        3 => Push,
        4 => [Upper[0], Upper[1], Upper[0], Upper[1]],
        _ => Enumerable.Range(0, days).Select(index => (index % 5) switch
        {
            0 => Push[0], 1 => Push[1], 2 => Push[2], 3 => Upper[0], _ => Upper[1]
        }).ToList()
    };

    public static int WeekNumber(DateOnly monday) => (monday.DayNumber - new DateOnly(2026, 1, 5).DayNumber) / 7;

    public static DateOnly MondayOf(DateOnly date) => date.AddDays(-(((int)date.DayOfWeek + 6) % 7));

    public static DayType TypeFor(string goal, int week, int liftDayIndex)
    {
        if (liftDayIndex == 0 && week % 4 == 3) return DayType.Max;
        var strengthShare = goal == "strength" ? 2 : 1;
        return (week + liftDayIndex) % 3 < strengthShare ? DayType.Strength : DayType.Hypertrophy;
    }

    public static PlanWeek Build(DateOnly monday, IReadOnlyList<int> liftDays, IReadOnlyDictionary<string, IReadOnlyList<string>> available,
                                 string goal, IReadOnlyDictionary<string, double> estimatedMax, LiftEngine? engine = null)
    {
        engine ??= new LiftEngine();
        var week = WeekNumber(monday);
        var days = liftDays.Distinct().OrderBy(day => day).ToList();
        var split = Split(days.Count);
        var plan = new List<PlanDay>();
        var used = new HashSet<string>();
        for (var day = 0; day < 7; day++)
        {
            var index = days.IndexOf(day);
            if (index < 0) { plan.Add(new(day, DayType.Rest, [])); continue; }
            var type = TypeFor(goal, week, index);
            var items = new List<PlanItem>();
            foreach (var group in split[index])
            {
                if (!available.TryGetValue(group, out var names) || names.Count == 0) continue;
                var pool = names.Select(ExerciseCatalog.Find).Where(exercise => exercise is not null).Select(exercise => exercise!)
                    .OrderByDescending(exercise => exercise.Compound).ToList();
                // A max-strength day tests big lifts only.
                if (type == DayType.Max) pool = pool.Where(exercise => exercise.Compound).ToList();
                if (pool.Count == 0) continue;
                // Compound lifts lead; the pick rotates each week, and one exercise is not used twice in a day or twice in a row across days.
                var fresh = pool.Where(exercise => !used.Contains(exercise.Id)).ToList();
                var choices = fresh.Count > 0 ? fresh : pool;
                var count = group is "arms" or "core" or "shoulders" ? 1 : 2;
                if (type == DayType.Max) count = 1;
                for (var pick = 0; pick < Math.Min(count, choices.Count); pick++)
                {
                    var exercise = choices[(week + pick + index) % choices.Count];
                    if (items.Any(item => item.Exercise == exercise.Id)) exercise = choices.First(candidate => items.All(item => item.Exercise != candidate.Id));
                    used.Add(exercise.Id);
                    items.Add(ItemFor(exercise, type, estimatedMax, engine));
                }
            }
            if (type == DayType.Max) items = items.Where(item => ExerciseCatalog.Find(item.Exercise)?.Compound == true).Take(3).ToList();
            plan.Add(items.Count == 0 ? new(day, DayType.Rest, []) : new(day, type, items));
        }
        return new(monday, plan);
    }

    private static PlanItem ItemFor(Exercise exercise, DayType type, IReadOnlyDictionary<string, double> estimatedMax, LiftEngine engine)
    {
        var (sets, reps, rest, rir) = type switch
        {
            DayType.Strength => (exercise.Compound ? 5 : 3, exercise.Compound ? 5 : 8, exercise.Compound ? 180 : 90, 2),
            DayType.Max => (1, 1, 300, 0),
            _ => (exercise.Compound ? 4 : 3, exercise.Compound ? 8 : 12, exercise.Compound ? 120 : 75, 2)
        };
        var kg = !exercise.Bodyweight && estimatedMax.TryGetValue(exercise.Id, out var max) ? engine.WeightFor(max, reps, rir) : 0;
        return new(exercise.Id, sets, reps, kg, rest);
    }

    /// <summary>Total minutes: working sets at about 45 seconds each plus the rest between them.</summary>
    public static int Minutes(PlanDay day) => (int)Math.Round(day.Items.Sum(item => item.Sets * 45 + (item.Sets - 1) * item.RestSeconds) / 60.0);
}
