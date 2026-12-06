namespace FamilyHub.Client.Core;

/// <summary>Energy targets from the setup answers (Mifflin-St Jeor resting energy, a moderate activity factor).</summary>
public static class Nutrition
{
    public static int Age(DateOnly birth, DateOnly today) => today.Year - birth.Year - (today < birth.AddYears(today.Year - birth.Year) ? 1 : 0);

    public static double RestingKcal(string sex, double kg, double cm, int age) =>
        10 * kg + 6.25 * cm - 5 * age + (sex == "male" ? 5 : sex == "female" ? -161 : -78);

    public static double MaintenanceKcal(string sex, double kg, double cm, int age, int liftDays) =>
        RestingKcal(sex, kg, cm, age) * (liftDays <= 2 ? 1.4 : liftDays <= 4 ? 1.55 : 1.7);

    /// <summary>Daily calories for the goal. Losing weight sets the deficit from the weight left and the days left (7700 kcal per kg), kept between 300 and 750.</summary>
    public static int DailyKcal(string goal, double maintenance, double kg, double? targetKg, int daysLeft)
    {
        var adjust = goal switch
        {
            "lose" when targetKg is { } target && daysLeft > 0 => -Math.Clamp((kg - target) * 7700 / daysLeft, 300, 750),
            "lose" => -400,
            "cut" => -400,
            "bulk" => 300,
            _ => 0
        };
        return (int)Math.Round((maintenance + adjust) / 10) * 10;
    }
}

/// <summary>When the weigh-in dialog is due and how much of the goal period is left.</summary>
public static class GoalClock
{
    public static bool WeighInDue(DateOnly? last, DateOnly today) => last is null || today.DayNumber - last.Value.DayNumber >= 3;

    public static int DaysLeft(DateOnly end, DateOnly today) => Math.Max(0, end.DayNumber - today.DayNumber);

    public static bool Over(DateOnly end, DateOnly today) => today > end;
}
