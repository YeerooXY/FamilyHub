using FamilyHub.App.Services;
using FamilyHub.Client.Core;
using Microsoft.Extensions.Localization;

namespace FamilyHub.App.Components;

/// <summary>Workout names, exercises and logged sets in the app's language, the same on every Fitness screen.</summary>
static class FitnessText
{
    /// <summary>A logged exercise by its catalogue name in the app's language; the lifter's own exercises keep their name.</summary>
    public static string Exercise(IStringLocalizer text, string name) => Find(name) is { } exercise ? text[exercise.Name].Value : name;

    public static Exercise? Find(string name) => ExerciseCatalog.All.FirstOrDefault(exercise => exercise.Name.Equals(name.Trim(), StringComparison.OrdinalIgnoreCase));

    /// <summary>The workout's name from what it trains: "Push day". A day whose exercises are not chosen yet is a workout day.</summary>
    public static string Day(IStringLocalizer text, PlanDay day) => text[day switch
    {
        { Type: DayType.Rest } => "Rest day",
        { Items.Count: 0 } => "Workout day",
        _ => PlanEngine.Focus(day) switch
        {
            "legs" => "Leg day", "push" => "Push day", "pull" => "Pull day", "upper" => "Upper body day", "arms" => "Arm day", "core" => "Core day", _ => "Full body day"
        }
    }].Value;

    /// <summary>"reps", or "s" for an exercise held for time.</summary>
    public static string Unit(IStringLocalizer text, string name) => text[Find(name)?.Hold == true ? "{0} s" : "{0} reps", ""].Value.Trim();

    public static string Kilos(AppStrings language, double kg) => kg.ToString("0.##", language.Culture);

    /// <summary>The working sets: "60 × 10, 60 × 8". Sets without a weight show only the reps or seconds: "12, 12, 10 reps".</summary>
    public static string Sets(AppStrings language, LiftLog log)
    {
        var sets = log.Working.ToList();
        return sets.All(set => set.Kg <= 0)
            ? string.Join(", ", sets.Select(set => set.Reps)) + " " + Unit(language, log.Exercise)
            : string.Join(", ", sets.Select(set => set.Kg > 0 ? Kilos(language, set.Kg) + " × " + set.Reps : set.Reps + " " + Unit(language, log.Exercise)));
    }
}
