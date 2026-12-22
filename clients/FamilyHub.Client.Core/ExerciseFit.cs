namespace FamilyHub.Client.Core;

/// <summary>
/// Which exercises suit a person, beyond the equipment. From 50 the plan leaves out work with a landing (jumps, hops, burpees), and
/// harder bodyweight work waits until the strength answers, or logged workouts, show the lifter can do it: nobody who cannot do a
/// push-up is given pike push-ups, dips or burpees (owner, 22 Dec 2026). A starred exercise is the lifter's own choice and stays.
/// </summary>
public static class ExerciseFit
{
    public const int GentleAge = 50;

    /// <summary>Work with a landing. Joints and tendons need months of preparation for it, so it is also kept from beginners.</summary>
    public static bool Impact(Exercise exercise) => exercise.Id is "box-jump" or "jump-squat" or "burpee" or "jump-rope";

    // The level (StrengthCheck) an exercise outside the progressions asks for.
    static (string Chain, int Level)[] Asks(string id) => id switch
    {
        "bench-dip" => [("push", 3)],
        "diamond-push-up" or "pike-push-up" or "ring-push-up" or "dip" => [("push", 4)],
        "burpee" => [("push", 3), ("squat", 3)],
        "box-jump" or "jump-rope" => [("squat", 3)],
        "step-up" => [("squat", 1)],
        // The bar sits far from the hips, so the lower back takes most of a mistake.
        "good-morning" => [("squat", 3)],
        "mountain-climber" => [("push", 2)],
        "ab-wheel" => [("push", 3), ("plank", 2)],
        "v-up" or "hollow-hold" => [("plank", 2)],
        "inverted-row" or "hanging-knee-raise" => [("pull", 2)],
        "leg-raise" or "toes-to-bar" => [("pull", 3), ("plank", 2)],
        _ => []
    };

    public static bool Suits(Exercise exercise, PlanContext context) => context.Favourite(exercise)
        // The number on an assisted pull-up machine is help, not load: less of it is harder, which the plan's weights cannot express.
        || exercise.Id != "assisted-pull-up" && !(context.Age >= GentleAge && Impact(exercise))
        && Asks(exercise.Id).All(ask => context.Level(ask.Chain) >= ask.Level)
        && (exercise.Chain is not { } chain || exercise.Rank <= Math.Max(context.Level(chain), Easiest(chain, context)));

    // The easiest variant the equipment allows stays open to everyone.
    static int Easiest(string chain, PlanContext context) =>
        ExerciseCatalog.All.Where(exercise => exercise.Chain == chain && context.Allows(exercise)).Select(exercise => exercise.Rank).DefaultIfEmpty(0).Min();

    /// <summary>The variant of a progression that suits the lifter: the hardest one at or below their level.</summary>
    public static Exercise? Variant(string chain, PlanContext context) => ExerciseCatalog.All
        .Where(exercise => exercise.Chain == chain && context.Allows(exercise) && Suits(exercise, context)).MaxBy(exercise => exercise.Rank);

    /// <summary>
    /// What takes the place of an exercise the lifter cannot do here: the same progression at their level, then the same region, the
    /// same kind of lift, a starred one, one with a weight when the original had one; with <paramref name="fits"/>, one whose lightest
    /// weight is not too heavy. Null when the group has nothing left.
    /// </summary>
    public static Exercise? Substitute(Exercise wanted, FitnessSetupChoices choices, PlanContext? context, IReadOnlyCollection<string> taken,
        Func<Exercise, bool>? fits = null)
    {
        if (wanted.Chain is { } chain && context is not null && Variant(chain, context) is { } variant && variant.Hold == wanted.Hold && !taken.Contains(variant.Id)) return variant;
        var region = ExerciseRegions.Of(wanted);
        var options = ExerciseCatalog.In(wanted.Group)
            .Where(exercise => exercise.Id != wanted.Id && !taken.Contains(exercise.Id) && FamilyWorkoutDay.Available(exercise, choices, context)
                && (exercise.Chain is not { } own || context is null || Variant(own, context)?.Id == exercise.Id))
            .ToList();
        if (fits is not null && options.Where(fits).ToList() is { Count: > 0 } loadable) options = loadable;
        return options.OrderBy(exercise => ExerciseRegions.Of(exercise) == region ? 0 : 1)
            .ThenBy(exercise => exercise.Hold == wanted.Hold ? 0 : 1)
            .ThenBy(exercise => exercise.Conditioning == wanted.Conditioning ? 0 : 1)
            .ThenBy(exercise => exercise.Compound == wanted.Compound ? 0 : 1)
            .ThenBy(exercise => context?.Favourite(exercise) == true ? 0 : 1)
            .ThenBy(exercise => exercise.Weighted == wanted.Weighted ? 0 : 1)
            .ThenBy(exercise => exercise.Icon == wanted.Icon ? 0 : 1)
            .FirstOrDefault();
    }
}
