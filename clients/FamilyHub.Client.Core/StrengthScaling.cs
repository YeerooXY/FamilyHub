namespace FamilyHub.Client.Core;

/// <summary>
/// One rule for how strength standards scale by sex, used by the starting weights (<see cref="LiftEstimates.StartingMax"/>) and the
/// muscle ranks (<see cref="MuscleMap.ExerciseScore"/>), so the two always agree.
/// <para>
/// Miller and colleagues (1993, Eur J Appl Physiol 66:254) found women about 52 percent as strong as men in the upper body and
/// 66 percent in the lower body in absolute terms. The standards here are multiples of body weight, and women weighed about
/// 80 percent of men, which gives about 0.65 and 0.8 per kilogram; other work puts the upper body at 60 to 70 percent of men's
/// per kilogram. The upper body uses the low end, 0.6, because starting weights should err light. "Other" takes the midpoint of
/// both, the same rule as the calorie and cardio formulas.
/// </para>
/// </summary>
public static class StrengthScaling
{
    public const double FemaleLowerBody = 0.8, FemaleUpperBody = 0.6;

    /// <summary>
    /// An exercise is lower body when at least half its work falls on the hips, legs and lower back (squats, lunges and also
    /// hinges such as the deadlift, which the catalogue files under back). Exercises without muscle data follow their group.
    /// </summary>
    public static bool LowerBody(string exerciseId) => MuscleMap.Work.TryGetValue(exerciseId, out var work)
        ? work.LowerBody : ExerciseCatalog.Find(exerciseId)?.Group == "legs";

    public static double Factor(string exerciseId, string? sex)
    {
        var female = LowerBody(exerciseId) ? FemaleLowerBody : FemaleUpperBody;
        return sex switch { "female" => female, "other" => (1 + female) / 2, _ => 1.0 };
    }
}
