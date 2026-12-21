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

    /// <summary>A workout's short name for a day picker: Push, Legs, Upper body.</summary>
    public static string Focus(IStringLocalizer text, string focus) => text[focus switch
    {
        "legs" => "Legs", "push" => "Push", "pull" => "Pull", "upper" => "Upper body", "arms" => "Arms", "core" => "Core", _ => "Full body"
    }].Value;

    /// <summary>A workout's name from its saved focus: Push day, Leg day.</summary>
    public static string DayOf(IStringLocalizer text, string focus) => text[focus switch
    {
        "legs" => "Leg day", "push" => "Push day", "pull" => "Pull day", "upper" => "Upper body day", "arms" => "Arm day", "core" => "Core day", _ => "Full body day"
    }].Value;

    /// <summary>How a planned exercise differs from last time: "+2.5 kg, +1 rep", "Same" or "New".</summary>
    public static string Change(IStringLocalizer text, AppStrings language, PlanChange change, bool seconds = false)
    {
        if (change.New) return text["New"].Value;
        if (change.Same) return text["Same"].Value;
        var parts = new List<string>();
        if (Math.Abs(change.Kg) >= 0.01) parts.Add((change.Kg > 0 ? "+" : "\u2212") + text["{0} kg", Kilos(language, Math.Abs(change.Kg))].Value);
        if (change.Reps != 0) parts.Add((change.Reps > 0 ? "+" : "\u2212") + text[seconds ? "{0} s" : Math.Abs(change.Reps) == 1 ? "{0} rep" : "{0} reps", Math.Abs(change.Reps)].Value);
        if (change.Sets != 0) parts.Add((change.Sets > 0 ? "+" : "\u2212") + text[Math.Abs(change.Sets) == 1 ? "{0} set" : "{0} sets", Math.Abs(change.Sets)].Value);
        return string.Join(", ", parts);
    }

    /// <summary>"reps", or "s" for timed sets.</summary>
    public static string Unit(IStringLocalizer text, bool seconds) => text[seconds ? "{0} s" : "{0} reps", ""].Value.Trim();

    /// <summary>One set with a weight: "60 kg × 10", or "20 kg × 40 s" for a carry.</summary>
    public static string Lift(AppStrings language, double kg, int reps, bool seconds) => $"{Kilos(language, kg)} kg \u00d7 {Count(language, reps, seconds)}";

    /// <summary>Reps as a number, seconds with their unit.</summary>
    public static string Count(IStringLocalizer text, int reps, bool seconds)
    {
        var number = reps.ToString(System.Globalization.CultureInfo.InvariantCulture);
        return seconds ? text["{0} s", number].Value : number;
    }

    public static string Kilos(AppStrings language, double kg) => kg.ToString("0.##", language.Culture);

    /// <summary>The working sets: "60 × 10, 60 × 8". Sets without a weight show only the reps or seconds: "12, 12, 10 reps".</summary>
    public static string Sets(AppStrings language, LiftLog log)
    {
        var sets = log.Working.ToList();
        return sets.All(set => set.Kg <= 0)
            ? string.Join(", ", sets.Select(set => set.Reps)) + " " + Unit(language, log.InSeconds)
            : string.Join(", ", sets.Select(set => set.Kg > 0 ? Kilos(language, set.Kg) + " × " + Count(language, set.Reps, log.InSeconds) : set.Reps + " " + Unit(language, log.InSeconds)));
    }
}
