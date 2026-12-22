namespace FamilyHub.Client.Core;

/// <summary>
/// When the app suggests cardio, and how hard. Losing weight and cutting get a session after every workout; keeping weight gets a
/// short walk; building strength or muscle gets one only when the last seven days had none, since a week without any is short of
/// what a heart needs. Jogging intervals are for a lifter whose legs and age are ready for them, on a day without leg work and not
/// two days in a row; everyone else walks uphill, which burns nearly as much without the landing.
/// </summary>
public static class CardioAdvice
{
    public const double JogBmi = 32;

    /// <summary>Whether the jogging intervals suit this person: under 50, not very heavy, and at least 26 squats.</summary>
    public static bool CanJog(Athlete athlete, int squatLevel) => !(athlete.Age >= ExerciseFit.GentleAge) && !(athlete.Bmi >= JogBmi) && squatLevel >= 3;

    /// <param name="recent">Days with cardio or a sport in the last week, today not included.</param>
    public static CardioProgram? Suggest(Athlete athlete, int squatLevel, PlanDay day, IReadOnlyCollection<DateOnly> recent, bool light = false)
    {
        var kg = athlete.KgOrDefault;
        // A climb that would take the heart near its maximum (a woman of 68 at 5 km/h) is walked slower.
        CardioProgram Uphill(double speed) => TreadmillPrograms.UphillWalk(kg, speed) is var walk && athlete.Age is { } age
            && walk.Blocks.Any(block => CardioEffort.HeartRate(block, age, athlete.Sex) >= CardioEffort.HighBpm(age)) && speed > 3.5 ? Uphill(speed - 0.5) : walk;
        var last = recent.Where(date => date < athlete.Today && date > athlete.Today.AddDays(-7)).ToList();
        return athlete.Goal?.Type switch
        {
            "maintain" => TreadmillPrograms.Preset("maintain", kg, 150),
            "lose" or "cut" when light => TreadmillPrograms.Preset("maintain", kg, 150),
            "lose" or "cut" when CanJog(athlete, squatLevel) && PlanEngine.Focus(day) is not ("legs" or "full") && !last.Contains(athlete.Today.AddDays(-1)) =>
                TreadmillPrograms.Preset("lose", kg, 350),
            "lose" or "cut" => Uphill(squatLevel <= 2 || athlete.Bmi >= JogBmi ? 4 : 5),
            "strength" or "bulk" when last.Count == 0 && !light => TreadmillPrograms.Preset("maintain", kg, 150),
            _ => null
        };
    }

    /// <summary>The days with cardio or a sport, from the saved entries.</summary>
    public static IReadOnlyCollection<DateOnly> Days(IEnumerable<FitnessEntry> entries) =>
        entries.Where(entry => entry.Kind is "cardio" or "activity").Select(entry => DateOnly.FromDateTime(entry.When.LocalDateTime)).ToHashSet();
}
