namespace FamilyHub.Client.Core;

/// <summary>Why the daily target is what it is. <see cref="Goal"/> is the plain goal; the others say what changed it.</summary>
public enum EnergyReason
{
    /// <summary>The goal's own target: the deficit for the weight and days left, a surplus for a bulk, or maintenance.</summary>
    Goal,
    /// <summary>The target weight is reached, so the target is maintenance.</summary>
    Reached,
    /// <summary>The goal's end date has passed; maintenance until a new goal is set.</summary>
    Ended,
    /// <summary>Under 18: no deficit.</summary>
    Minor,
    /// <summary>Under BMI 18.5: no deficit.</summary>
    Underweight,
    /// <summary>The goal asks for more than the deficit allows (750 kcal a day, 1 percent of body weight a week), so it takes longer.</summary>
    Pace,
    /// <summary>The target was raised to the daily minimum.</summary>
    Floor
}

/// <summary>A daily calorie target with the maintenance estimate it comes from and the reason for it.</summary>
public sealed record EnergyTarget(int Kcal, int MaintenanceKcal, EnergyReason Reason);

/// <summary>
/// Energy targets from the person (Mifflin-St Jeor resting energy, an activity factor from the lift days). The activity factor
/// already counts the training, so workout and treadmill calories are shown on their own and never added to the daily target.
/// </summary>
public static class Nutrition
{
    public const double KcalPerKg = 7700;

    /// <summary>The most a weight-loss target may take off in a week: 1 percent of body weight (owner's brief, 8 Dec 2026).</summary>
    public const double MaxWeeklyLoss = 0.01;

    public const int MinDeficit = 300, MaxDeficit = 750, CutDeficit = 400, BulkSurplus = 300;

    public static int Age(DateOnly birth, DateOnly today) => today.Year - birth.Year - (today < birth.AddYears(today.Year - birth.Year) ? 1 : 0);

    public static double RestingKcal(string sex, double kg, double cm, int age) =>
        10 * kg + 6.25 * cm - 5 * age + (sex == "male" ? 5 : sex == "female" ? -161 : -78);

    public static double MaintenanceKcal(string sex, double kg, double cm, int age, int liftDays) =>
        RestingKcal(sex, kg, cm, age) * (liftDays <= 2 ? 1.4 : liftDays <= 4 ? 1.55 : 1.7);

    /// <summary>
    /// The lowest daily target the app sets on its own: 1200 kcal for women and 1500 for men, the usual lower ends of supervised
    /// weight-loss programmes; "other" takes the midpoint. Lower intakes need a doctor or dietitian.
    /// </summary>
    public static int Floor(string? sex) => sex switch { "female" => 1200, "male" => 1500, _ => 1350 };

    /// <summary>
    /// The daily target, or null until the profile, goal and a body weight exist. Rules apply in this order: no deficit under 18,
    /// under BMI 18.5, once the target weight is reached or after the goal's end date; then the goal's deficit (losing: the weight
    /// left over the days left at 7700 kcal per kg, kept between 300 and 750; cutting: 400), cut to at most 1 percent of body weight
    /// a week, and never below <see cref="Floor"/> (nor above maintenance). A bulk adds 300 until its target or end date.
    /// </summary>
    public static EnergyTarget? Target(Athlete athlete)
    {
        if (athlete is not { Person: { } person, Goal: { } goal, Kg: { } kg, Age: { } age }) return null;
        var maintenance = MaintenanceKcal(person.Sex, kg, person.HeightCm, age, athlete.LiftDays.Count);
        EnergyTarget Make(double kcal, EnergyReason reason) => new(Round(kcal), Round(maintenance), reason);
        switch (goal.Type)
        {
            case "lose" or "cut":
                if (athlete.Minor) return Make(maintenance, EnergyReason.Minor);
                if (athlete.Bmi < GoalAdvice.Underweight) return Make(maintenance, EnergyReason.Underweight);
                if (goal.TargetKg is { } target && kg <= target + 0.05) return Make(maintenance, EnergyReason.Reached);
                var daysLeft = GoalClock.DaysLeft(goal.End, athlete.Today);
                if (daysLeft == 0) return Make(maintenance, EnergyReason.Ended);
                var wanted = goal.Type == "lose" && goal.TargetKg is { } aim ? (kg - aim) * KcalPerKg / daysLeft : CutDeficit;
                var deficit = Math.Min(Math.Clamp(wanted, MinDeficit, MaxDeficit), MaxWeeklyLoss * kg * KcalPerKg / 7);
                var reason = wanted > deficit + 1 ? EnergyReason.Pace : EnergyReason.Goal;
                if (maintenance - deficit < Floor(person.Sex)) return Make(Math.Min(maintenance, Floor(person.Sex)), EnergyReason.Floor);
                return Make(maintenance - deficit, reason);
            case "bulk":
                if (goal.TargetKg is { } gain && kg >= gain - 0.05) return Make(maintenance, EnergyReason.Reached);
                if (GoalClock.DaysLeft(goal.End, athlete.Today) == 0) return Make(maintenance, EnergyReason.Ended);
                return Make(maintenance + BulkSurplus, EnergyReason.Goal);
            default:
                return Make(maintenance, EnergyReason.Goal);
        }
    }

    static int Round(double kcal) => (int)Math.Round(kcal / 10) * 10;
}

/// <summary>When the weigh-in dialog is due and how much of the goal period is left.</summary>
public static class GoalClock
{
    public static bool WeighInDue(DateOnly? last, DateOnly today) => last is null || today.DayNumber - last.Value.DayNumber >= 3;

    public static int DaysLeft(DateOnly end, DateOnly today) => Math.Max(0, end.DayNumber - today.DayNumber);

    public static bool Over(DateOnly end, DateOnly today) => today > end;
}
