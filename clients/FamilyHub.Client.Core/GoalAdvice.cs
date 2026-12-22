namespace FamilyHub.Client.Core;

/// <summary>A warning about a chosen target weight or pace.</summary>
public enum TargetWarning { None, UnderHealthy, BulkPastObese, TooFast }

/// <summary>
/// Goal advice for setup from body mass index (weight in kg over height in metres squared, CDC adult categories: under 18.5
/// underweight, 25 overweight, 30 obese). BMI is a screening number: it reads high for muscular people, so it suggests goals
/// and warns, and never decides alone. Losing weight is not offered under BMI 18.5 or under 18.
/// </summary>
public static class GoalAdvice
{
    public const double Underweight = 18.5, Overweight = 25, Obese = 30, Middle = 22;

    /// <summary>The pace setup suggests: 0.7 percent of body weight a week down, 0.25 percent up.</summary>
    public const double SuggestedLoss = 0.007, SuggestedGain = 0.0025;

    static double Metres(double cm) => Math.Max(1.2, cm / 100);

    public static double Bmi(double kg, double cm) => kg / (Metres(cm) * Metres(cm));

    public static double WeightAt(double bmi, double cm) => bmi * Metres(cm) * Metres(cm);

    /// <summary>"under", "healthy", "over" or "obese".</summary>
    public static string Category(double bmi) => bmi < Underweight ? "under" : bmi < Overweight ? "healthy" : bmi < Obese ? "over" : "obese";

    /// <summary>Whether setup offers a goal: losing weight and cutting need BMI 18.5 or more and an age of 18 or more.</summary>
    public static bool Offered(string goal, double bmi, int age) => goal is not ("lose" or "cut") || bmi >= Underweight && age >= Athlete.AdultAge;

    /// <summary>The goals to point out: losing weight from BMI 30, cutting or strength from 25, bulking under 18.5, none in between.</summary>
    public static IReadOnlyList<string> Suggested(double bmi, int age) =>
        (bmi >= Obese ? ["lose"] : bmi >= Overweight ? ["cut", "strength"] : bmi < Underweight ? ["bulk"] : Array.Empty<string>())
        .Where(goal => Offered(goal, bmi, age)).ToList();

    /// <summary>
    /// The target setup starts from. Losing aims at BMI 22 but takes off at least 2 kg and at most a tenth of the body weight; a cut
    /// takes off 4 percent (at least 2 kg); a bulk adds 5 percent (at least 2 kg). A loss never starts below BMI 18.5.
    /// </summary>
    public static double DefaultTarget(string type, double kg, double cm)
    {
        var target = type switch
        {
            "lose" => kg - Math.Clamp(kg - WeightAt(Middle, cm), 2, kg * 0.10),
            "cut" => kg - Math.Max(2, kg * 0.04),
            "bulk" => kg + Math.Max(2, kg * 0.05),
            _ => kg
        };
        if (type is "lose" or "cut") target = Math.Min(kg, Math.Max(target, Math.Ceiling(WeightAt(Underweight, cm) * 10) / 10));
        return Math.Round(target, 1);
    }

    /// <summary>Weeks at the suggested pace, never fewer than the daily target needs (<see cref="FewestWeeks"/>): 4 to 52 for a loss, 8 to 52 for a gain, 12 otherwise.</summary>
    public static int SuggestedWeeks(string type, double kg, double target) => type switch
    {
        "lose" or "cut" => (int)Math.Clamp(Math.Max(Math.Round(Math.Abs(kg - target) / (kg * SuggestedLoss)), FewestWeeks(type, kg, target)), 4, 52),
        "bulk" => (int)Math.Clamp(Math.Max(Math.Round(Math.Abs(target - kg) / (kg * SuggestedGain)), Math.Ceiling((target - kg) * Nutrition.KcalPerKg / (Nutrition.BulkSurplus * 7))), 8, 52),
        _ => 12
    };

    /// <summary>
    /// The fewest weeks a loss takes at the most the daily target takes off: 750 kcal a day (about 0.68 kg a week) and 1 percent of
    /// body weight a week, whichever is less, counted week by week as the weight falls. 100 kg to 70 kg takes 44 weeks. A cut takes off
    /// 400 kcal a day, so it needs longer: 80 kg to 76.8 kg takes 9 weeks.
    /// </summary>
    public static int FewestWeeks(string type, double kg, double target)
    {
        var weeks = 0;
        var deficit = type == "cut" ? Nutrition.CutDeficit : Nutrition.MaxDeficit;
        for (var now = kg; now > target + 0.05 && weeks < 520; weeks++)
            now -= Math.Min(now * Nutrition.MaxWeeklyLoss, deficit * 7 / Nutrition.KcalPerKg);
        return weeks;
    }

    /// <summary>Whether a loss asks for fewer weeks than the daily target needs, whatever the target's other warnings.</summary>
    public static bool TooFast(string type, double kg, double target, int weeks) => type is "lose" or "cut" && weeks < FewestWeeks(type, kg, target);

    /// <summary>A warning for a target: under BMI 18.5, a bulk to BMI 30 or more, or a loss in fewer weeks than <see cref="FewestWeeks"/>.</summary>
    public static TargetWarning Check(string type, double kg, double target, double cm, int weeks)
    {
        if (target < WeightAt(Underweight, cm) - 0.05 && target < kg) return TargetWarning.UnderHealthy;
        if (type == "bulk" && target >= WeightAt(Obese, cm) - 0.05) return TargetWarning.BulkPastObese;
        if (TooFast(type, kg, target, weeks)) return TargetWarning.TooFast;
        return TargetWarning.None;
    }
}
