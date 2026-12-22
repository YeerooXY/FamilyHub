namespace FamilyHub.Client.Core;

/// <summary>
/// The level a lifter has earned on each progression (push-ups, pull-ups, squats, planks) from the logged workouts. Logging a
/// variant earns its level; a working set of 15 reps, counting the ones left in reserve, or a 60-second hold, earns the next one. The plan uses whichever is
/// higher, this or the setup answer, so the exercises get harder as the lifter does and never drop back on their own.
/// </summary>
public static class StrengthProgress
{
    public const int RepsToMoveUp = 15, SecondsToMoveUp = 60;

    /// <summary>Lowering from the bar is slow and hard, so ten of them already show the strength for a pull-up.</summary>
    static int RepsFor(Exercise exercise) => exercise.Id == "negative-pull-up" ? 10 : RepsToMoveUp;

    /// <summary>The level each progression has reached. With a context the next step is one the lifter's equipment allows, so a missing
    /// box or band never holds anybody on the step before it.</summary>
    public static Dictionary<string, int> Earned(IEnumerable<FitnessEntry> entries, PlanContext? context = null)
    {
        var logs = entries.Where(entry => entry.Kind == "lift").Select(WorkoutRecents.Read).OfType<LiftLog>().ToList();
        var earned = new Dictionary<string, int>();
        foreach (var exercise in ExerciseCatalog.All.Where(exercise => exercise.Chain is not null))
        {
            var mine = logs.Where(log => WorkoutRecents.Matches(log, exercise.Name)).ToList();
            if (mine.Count == 0) continue;
            var goal = exercise.Hold ? SecondsToMoveUp : RepsFor(exercise);
            var next = ExerciseCatalog.All.Where(other => other.Chain == exercise.Chain && other.Rank > exercise.Rank && context?.Allows(other) != false).Select(other => other.Rank).DefaultIfEmpty(exercise.Rank).Min();
            var level = mine.Any(log => log.Working.Any(set => (exercise.Hold ? set.Reps : set.Reps > 0 ? set.Reps + LiftProgression.Reserve(set.Rir) : 0) >= goal)) ? next : exercise.Rank;
            earned[exercise.Chain!] = Math.Max(level, earned.GetValueOrDefault(exercise.Chain!));
        }
        return earned;
    }

    /// <summary>The plan context with what these entries show (levels earned, exercises logged) and the lifter's age added.</summary>
    public static PlanContext? WithProgress(this PlanContext? context, IReadOnlyCollection<FitnessEntry> entries, int? age) =>
        context is null ? null : context with { Earned = Earned(entries, context), Lifted = WorkoutRecents.Heaviest(entries).Keys.ToHashSet(), Age = age };
}
