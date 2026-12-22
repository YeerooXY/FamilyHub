namespace FamilyHub.Client.Core;

/// <summary>Where a body weight came from: a trend over several days of weigh-ins, one weigh-in, or the setup answer.</summary>
public enum WeightSource { Trend, WeighIn, Setup }

/// <summary>A body weight with its source and the newest day it rests on. <paramref name="Days"/> counts the weigh-in days behind a trend.</summary>
public sealed record WeightEstimate(double Kg, WeightSource Source, DateOnly ObservedOn, int Days = 1)
{
    /// <summary>The rule that produced it, kept with anything saved from it so a later rule change is visible.</summary>
    public const string Method = "weight-median-v1";
}

/// <summary>
/// The person on one day, as every fitness calculator reads them: profile, age, goal and one body weight. It is derived from the
/// saved entries and never saved itself.
/// <para>
/// Body weight is the median of the daily weigh-ins over the last <see cref="TrendDays"/> days once at least
/// <see cref="TrendMinDays"/> days have one (one median per day), so a heavy morning or a salty dinner does not move calories,
/// starting weights and ranks. With fewer days it is the newest weigh-in, and with none the weight given in setup. Weigh-ins
/// dated after <see cref="Today"/> are ignored.
/// </para>
/// </summary>
public sealed record Athlete(DateOnly Today, FitnessProfile? Person, FitnessGoal? Goal, WeightEstimate? Weight, IReadOnlyList<int> LiftDays)
{
    public const int TrendDays = 14, TrendMinDays = 3, AdultAge = 18;

    /// <summary>Used where a weight must exist (a cardio estimate before setup); every planned number uses <see cref="Weight"/>.</summary>
    public const double DefaultKg = 70;

    public int? Age => Person is { } person ? Nutrition.Age(person.Birth, Today) : null;
    public string? Sex => Person?.Sex;
    public double? Kg => Weight?.Kg;
    public double KgOrDefault => Weight?.Kg ?? DefaultKg;
    public double? Bmi => Person is { } person && Kg is { } kg ? GoalAdvice.Bmi(kg, person.HeightCm) : null;

    /// <summary>Under 18: no calorie deficit and no one-rep max checks. Children and teenagers grow, and adult formulas and maximum efforts do not suit them.</summary>
    public bool Minor => Age is < AdultAge;

    /// <summary>Max-strength checks (single heavy reps) are for adults under 50: later, heavy sets of five show the same with less strain.</summary>
    public bool MaxChecks => !Minor && !(Age >= ExerciseFit.GentleAge);

    public static Athlete From(FitnessState state, DateOnly today)
    {
        var readings = state.WeighIns.Count > 0 ? state.WeighIns
            : state.LastKg is { } draft ? [new WeighIn(new DateTimeOffset(today.ToDateTime(new TimeOnly(12, 0))), draft)] : [];
        var weight = WeightOn(readings, today, day => DateOnly.FromDateTime(day.LocalDateTime))
            ?? (state.Target is { } goal ? new WeightEstimate(goal.StartKg, WeightSource.Setup, goal.Start) : null);
        return new(today, state.Person, state.Target, weight, state.Choices?.Days ?? []);
    }

    /// <summary>The body weight on a day from the weigh-ins (see the class summary), or null when none is dated on or before it.</summary>
    public static WeightEstimate? WeightOn(IEnumerable<WeighIn> readings, DateOnly today, Func<DateTimeOffset, DateOnly> localDay)
    {
        var days = readings.Where(reading => double.IsFinite(reading.Kg) && reading.Kg > 0)
            .GroupBy(reading => localDay(reading.When)).Where(day => day.Key <= today)
            .OrderBy(day => day.Key).Select(day => (Day: day.Key, Kg: Median(day.Select(reading => reading.Kg)), Newest: day.MaxBy(reading => reading.When)!.Kg))
            .ToList();
        if (days.Count == 0) return null;
        var recent = days.Where(day => day.Day.DayNumber > today.DayNumber - TrendDays).ToList();
        if (recent.Count >= TrendMinDays) return new(Math.Round(Median(recent.Select(day => day.Kg)), 1), WeightSource.Trend, recent[^1].Day, recent.Count);
        return new(days[^1].Newest, WeightSource.WeighIn, days[^1].Day);
    }

    static double Median(IEnumerable<double> values)
    {
        var sorted = values.Order().ToList();
        return sorted.Count % 2 == 1 ? sorted[sorted.Count / 2] : (sorted[sorted.Count / 2 - 1] + sorted[sorted.Count / 2]) / 2;
    }
}
