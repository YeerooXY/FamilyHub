using System.Text.Json;

namespace FamilyHub.Client.Core;

/// <summary>A session done outside the plan, such as a bike ride ("activity" entry). Energy is an estimate, kept as it was saved.</summary>
public sealed record ActivityLog(DateTimeOffset When, string Sport, int Seconds, string Effort, double Kcal, double? Km = null);

/// <summary>One kind of session, named by its text key ("Running" alone is the text for something in progress), and its energy use at an easy, moderate and hard effort, in METs.</summary>
public sealed record Sport(string Id, string Name, double Easy, double Moderate, double Hard);

public static class Activities
{
    public const string Kind = "activity", Other = "other";
    public const int MinMinutes = 5, MaxMinutes = 360;
    public static readonly string[] Efforts = ["easy", "moderate", "hard"];

    // METs from the 2011 Compendium of Physical Activities: the slow, usual and fast entries of each sport. "Other" spans light to hard exercise.
    public static readonly IReadOnlyList<Sport> Sports =
    [
        new("cycling", "Cycling", 4.0, 6.8, 10.0), new("walking", "Walking", 3.0, 3.5, 5.0), new("running", "Running (sport)", 7.0, 9.0, 11.0),
        new("swimming", "Swimming", 5.8, 8.3, 9.8), new("hiking", "Hiking", 5.3, 6.0, 7.8), new("ball", "Ball games", 4.5, 6.5, 8.0),
        new("yoga", "Yoga", 2.5, 3.3, 4.0), new(Other, "Other exercise", 3.5, 5.0, 7.0)
    ];

    /// <summary>The sport with this id; one a newer app added reads as other exercise.</summary>
    public static Sport Find(string id) => Sports.FirstOrDefault(sport => sport.Id == id) ?? Sports[^1];

    /// <summary>MET times the lifter's own resting energy per hour (<see cref="LiftEstimates.MetHourKcal"/>) times the hours.</summary>
    public static double Kcal(Sport sport, string effort, int seconds, double metHourKcal) =>
        (effort switch { "easy" => sport.Easy, "hard" => sport.Hard, _ => sport.Moderate }) * metHourKcal * seconds / 3600.0;

    public static ActivityLog ToActivity(this FitnessEntry entry) => new(entry.When, entry.Data.GetProperty("sport").GetString()!,
        entry.Data.GetProperty("seconds").GetInt32(), entry.Data.GetProperty("effort").GetString()!, entry.Data.GetProperty("kcal").GetDouble(),
        entry.Data.TryGetProperty("km", out var km) ? km.GetDouble() : null);

    /// <summary>Pass the entry's id when a session is edited, so the server replaces it.</summary>
    public static PendingFitness Entry(ActivityLog log, string? id = null)
    {
        var data = new Dictionary<string, object> { ["sport"] = log.Sport, ["seconds"] = log.Seconds, ["effort"] = log.Effort, ["kcal"] = Math.Round(log.Kcal) };
        if (log.Km is { } km) data["km"] = Math.Round(km, 2);
        return new(id ?? PendingFitness.NewId(), Kind, log.When.ToUnixTimeSeconds(), JsonSerializer.Serialize(data));
    }
}

/// <summary>What was done since Monday: days with a workout or another session, minutes of cardio, and the energy of everything logged.</summary>
public sealed record FitnessWeek(int Days, int CardioMinutes, double Kcal)
{
    public static FitnessWeek From(IEnumerable<FitnessEntry> entries, DateOnly today, double metHourKcal)
    {
        var monday = PlanEngine.MondayOf(today);
        var days = new HashSet<DateOnly>();
        double seconds = 0, kcal = 0;
        foreach (var entry in entries)
        {
            var day = DateOnly.FromDateTime(entry.When.LocalDateTime);
            if (day < monday || day > today) continue;
            switch (entry.Kind)
            {
                case "lift" when WorkoutRecents.Read(entry) is { } log: kcal += LiftEstimates.Kcal(log, metHourKcal); break;
                case "cardio": var run = entry.ToCardioRun(); (seconds, kcal) = (seconds + run.Seconds, kcal + run.Kcal); break;
                case Activities.Kind: var session = entry.ToActivity(); (seconds, kcal) = (seconds + session.Seconds, kcal + session.Kcal); break;
                case "beep": break;
                default: continue;
            }
            days.Add(day);
        }
        return new(days.Count, (int)(seconds / 60), kcal);
    }
}
