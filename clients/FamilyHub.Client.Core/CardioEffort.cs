namespace FamilyHub.Client.Core;

/// <summary>
/// How hard one treadmill stretch is and the heart rate to expect on it. Effort comes from the stretch's metabolic
/// equivalents (ACSM walking and running equations, <see cref="CardioProgram.Met"/>), so a steep walk counts as hard as a
/// run. The heart rate puts that effort on the person's heart rate reserve: maximum from Tanaka (208 − 0.7 × age), the
/// fitness ceiling from age (men 18 − 0.15 × age METs, Morris 1993; women 14.7 − 0.13 × age, Gulati 2005), and the share of
/// the oxygen reserve taken as the share of the heart rate reserve (Swain). An estimate until a strap measures it.
/// </summary>
public static class CardioEffort
{
    /// <summary>Resting heart rate used until one is measured.</summary>
    public const int RestingBpm = 70;

    /// <summary>easy (under 3 METs), moderate (under 6), hard (under 9) or max.</summary>
    public static string Zone(CardioBlock block) => CardioProgram.Met(block.SpeedKmh, block.InclinePercent) switch
    {
        < 3 => "easy", < 6 => "moderate", < 9 => "hard", _ => "max"
    };

    /// <summary>The person's own effort on a stretch, by the share of their oxygen reserve it takes (ACSM intensity bands):
    /// easy under 40 percent, moderate under 60, hard under 85, max from there. The same pace is easier for a fitter person.</summary>
    public static string Zone(CardioBlock block, int age, string? sex) => Reserve(block, age, sex) switch
    {
        < 0.40 => "easy", < 0.60 => "moderate", < 0.85 => "hard", _ => "max"
    };

    /// <summary>The share of the oxygen reserve a stretch takes, from 0 to 1, with the fitness ceiling from age and sex ("other"
    /// takes the midpoint of the two formulas, the same rule as calories and strength).</summary>
    public static double Reserve(CardioBlock block, int age, string? sex)
    {
        double women = 14.7 - 0.13 * age, men = 18 - 0.15 * age;
        var ceiling = Math.Max(6, sex switch { "female" => women, "other" => (women + men) / 2, _ => men });
        return Math.Clamp((CardioProgram.Met(block.SpeedKmh, block.InclinePercent) - 1) / (ceiling - 1), 0, 1);
    }

    public static int MaxBpm(int age) => (int)Math.Round(208 - 0.7 * age);

    /// <summary>The heart rate that counts as near the maximum, 90 percent of it: 175 at 20, 156 at 50.</summary>
    public static int HighBpm(int age) => (int)Math.Round(MaxBpm(age) * 0.9);

    /// <summary>The expected heart rate on a stretch, to the nearest 5 beats, never above the maximum.</summary>
    public static int HeartRate(CardioBlock block, int age, string? sex)
    {
        var bpm = RestingBpm + Reserve(block, age, sex) * (MaxBpm(age) - RestingBpm);
        return (int)(Math.Round(bpm / 5) * 5);
    }
}
