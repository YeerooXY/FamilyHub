namespace FamilyHub.Client.Core;

/// <summary>What a food holds, in kcal and grams. The last four are unknown for some foods.</summary>
public sealed record FoodValues(double Kcal, double Protein, double Carbs, double Fat, double? Sugar = null, double? Saturated = null, double? Fibre = null, double? Salt = null)
{
    public static readonly FoodValues None = new(0, 0, 0, 0, 0, 0, 0, 0);

    public static FoodValues operator *(FoodValues values, double by) => new(values.Kcal * by, values.Protein * by, values.Carbs * by, values.Fat * by,
        values.Sugar * by, values.Saturated * by, values.Fibre * by, values.Salt * by);

    /// <summary>An unknown figure counts as nothing, so a day's sum shows what is known.</summary>
    public static FoodValues operator +(FoodValues left, FoodValues right) => new(left.Kcal + right.Kcal, left.Protein + right.Protein, left.Carbs + right.Carbs, left.Fat + right.Fat,
        (left.Sugar ?? 0) + (right.Sugar ?? 0), (left.Saturated ?? 0) + (right.Saturated ?? 0), (left.Fibre ?? 0) + (right.Fibre ?? 0), (left.Salt ?? 0) + (right.Salt ?? 0));
}

/// <summary>What a person should eat in a day.</summary>
public sealed record FoodTarget(int Kcal, int Protein, int Carbs, int Fat);

/// <summary>The food diary's sums (29 Dec 2026, docs/plans/food). The letters come from the server (music_web/food_score.py).</summary>
public static class FoodDiary
{
    /// <summary>What an adult should have in a day at least (fibre) or at most, in grams: the EU's reference intakes, and EFSA's for fibre.</summary>
    public const int Fibre = 25, Sugar = 90, Saturated = 20, Salt = 6;

    /// <summary>
    /// The daily target in calories (<see cref="Nutrition.Target"/>) split into protein, fat and carbohydrates, or null while Fitness has no target.
    /// Protein goes by body weight: 1.6 g per kg, 1.8 while gaining and 2 while losing, when it protects the muscles. Above a BMI of 25 the
    /// weight at 25 counts, because fat needs none. Fat gives 30 percent of the energy, and carbohydrates the rest.
    /// </summary>
    public static FoodTarget? Target(Athlete athlete)
    {
        if (Nutrition.Target(athlete) is not { } energy || athlete is not { Person: { } person, Kg: { } kg }) return null;
        var meters = person.HeightCm / 100.0;
        var each = athlete.Minor ? 1.4 : athlete.Goal?.Type switch { "lose" or "cut" => 2.0, "bulk" => 1.8, _ => 1.6 };
        var protein = Math.Min(each * Math.Min(kg, 25 * meters * meters), 0.35 * energy.Kcal / 4);
        var fat = 0.3 * energy.Kcal / 9;
        return new(energy.Kcal, Five(protein), Five((energy.Kcal - 4 * protein - 9 * fat) / 4), Five(fat));
    }

    static int Five(double grams) => (int)Math.Round(grams / 5) * 5;

    /// <summary>The letter of a meal or a day: each food's letter counts as much as its calories. Null when nothing in it has a letter.</summary>
    public static string? Letter(IEnumerable<(string? Score, double Kcal)> foods)
    {
        double worth = 0, kcal = 0;
        foreach (var (score, energy) in foods)
        {
            if (score is not { Length: 1 } || "EDCBA".IndexOf(score[0]) is not (>= 0 and var place)) continue;
            var weight = Math.Max(energy, 1); // a glass of water alone is still an A
            worth += weight * (place + 1);
            kcal += weight;
        }
        return kcal > 0 ? Letter(worth / kcal) : null;
    }

    public static string Letter(double quality) => "EDCBA"[Math.Clamp((int)Math.Round(quality, MidpointRounding.AwayFromZero), 1, 5) - 1].ToString();

    /// <summary>One press of + or -: a whole piece, half a litre, 10 g; small amounts move in smaller steps.</summary>
    public static double Step(string unit, double amount) => unit switch
    {
        "g" => amount < 50 ? 5 : amount < 200 ? 10 : 50,
        "ml" => amount < 100 ? 10 : 50,
        "l" => amount < 1 ? 0.1 : 0.5,
        "dl" => 0.5,
        "portion" or "bowl" => amount < 1 ? 0.25 : amount < 3 ? 0.5 : 1,
        _ => amount < 1 ? 0.25 : 1
    };

    /// <summary>The next amount up or down, on the step's own grid: 4.8 l goes to 5 and 4.5.</summary>
    public static double Next(string unit, double amount, int direction)
    {
        var step = Step(unit, direction > 0 ? amount : amount - 0.001);
        var places = amount / step;
        var next = (direction > 0 ? Math.Floor(places + 0.001) + 1 : Math.Ceiling(places - 0.001) - 1) * step;
        return Math.Round(Math.Clamp(next, Least(unit), 10000), 2);
    }

    /// <summary>The next amount of a food inside a combined one: half and whole pieces, and nothing at all when it was left out.</summary>
    public static double NextPart(string unit, double amount, int direction)
    {
        if (unit is not ("g" or "ml" or "dl" or "l"))
            return direction > 0 ? amount < 1 ? Math.Floor(amount * 2 + 0.001) / 2 + 0.5 : Math.Floor(amount + 0.001) + 1 : amount <= 1 ? Math.Max(0, Math.Ceiling(amount * 2 - 0.001) / 2 - 0.5) : Math.Ceiling(amount - 0.001) - 1;
        return direction > 0 ? amount < Least(unit) ? Least(unit) : Next(unit, amount, 1) : amount <= Least(unit) ? 0 : Next(unit, amount, -1);
    }

    public static double Least(string unit) => unit switch { "g" or "ml" => 5, "l" => 0.1, "dl" => 0.5, _ => 0.25 };

    /// <summary>The first cell of a month's calendar: a Monday.</summary>
    public static DateOnly Grid(DateOnly month) => new DateOnly(month.Year, month.Month, 1) is var first ? first.AddDays(-(((int)first.DayOfWeek + 6) % 7)) : first;
}
