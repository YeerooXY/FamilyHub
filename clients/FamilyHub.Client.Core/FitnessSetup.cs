using System.Text.Json;

namespace FamilyHub.Client.Core;

public sealed record FitnessProfile(DateOnly Birth, string Sex, double HeightCm);

public sealed record FitnessSetupChoices(IReadOnlyList<int> Days, IReadOnlyDictionary<string, IReadOnlyList<string>> Exercises, IReadOnlyList<string> Devices);

public sealed record FitnessGoal(string Type, DateOnly Start, DateOnly End, double StartKg, double? TargetKg);

/// <summary>Everything the setup collects, as the app holds it. Each part is saved as one entry kind and replaced when it changes.</summary>
public sealed class FitnessState
{
    public const string ProfileKind = "profile", SetupKind = "setup", GoalKind = "goal", PlanKind = "plan";

    public FitnessProfile? Person { get; set; }
    public FitnessSetupChoices? Choices { get; set; }
    public FitnessGoal? Target { get; set; }
    public PlanWeek? Week { get; set; }
    public DateOnly? LastWeighIn { get; set; }
    public double? LastKg { get; set; }
    public Dictionary<string, string> Ids { get; } = [];

    public bool Ready => Person is not null && Choices is not null && Target is not null;

    /// <summary>Keeps the newest entry of each kind. The entries arrive newest first.</summary>
    public static FitnessState From(IEnumerable<FitnessEntry> entries)
    {
        var state = new FitnessState();
        foreach (var entry in entries.OrderByDescending(entry => entry.At))
        {
            try
            {
                switch (entry.Kind)
                {
                    case "profile" when state.Person is null:
                        state.Person = new(DateOnly.Parse(entry.Data.GetProperty("birth").GetString()!), entry.Data.GetProperty("sex").GetString()!, entry.Data.GetProperty("height_cm").GetDouble());
                        state.Ids[ProfileKind] = entry.Id; break;
                    case "setup" when state.Choices is null:
                        state.Choices = new(entry.Data.GetProperty("days").EnumerateArray().Select(day => day.GetInt32()).ToList(),
                            entry.Data.GetProperty("exercises").EnumerateObject().ToDictionary(group => group.Name,
                                group => (IReadOnlyList<string>)group.Value.EnumerateArray().Select(name => name.GetString()!).ToList()),
                            entry.Data.GetProperty("devices").EnumerateArray().Select(name => name.GetString()!).ToList());
                        state.Ids[SetupKind] = entry.Id; break;
                    case "goal" when state.Target is null:
                        state.Target = new(entry.Data.GetProperty("type").GetString()!, DateOnly.Parse(entry.Data.GetProperty("start").GetString()!),
                            DateOnly.Parse(entry.Data.GetProperty("end").GetString()!), entry.Data.GetProperty("start_kg").GetDouble(),
                            entry.Data.TryGetProperty("target_kg", out var target) ? target.GetDouble() : null);
                        state.Ids[GoalKind] = entry.Id; break;
                    case "plan" when state.Week is null:
                        state.Week = ReadWeek(entry.Data); state.Ids[PlanKind] = entry.Id; break;
                    case "weighin" when state.LastKg is null:
                        state.LastKg = entry.Data.GetProperty("kg").GetDouble();
                        state.LastWeighIn = DateOnly.FromDateTime(entry.When.UtcDateTime); break;
                }
            }
            catch (Exception ex) when (ex is KeyNotFoundException or InvalidOperationException or FormatException) { }
        }
        return state;
    }

    static PlanWeek ReadWeek(JsonElement data) => new(DateOnly.Parse(data.GetProperty("week").GetString()!),
        data.GetProperty("days").EnumerateArray().Select(day => new PlanDay(day.GetProperty("day").GetInt32(),
            Enum.Parse<DayType>(day.GetProperty("type").GetString()!, true),
            day.GetProperty("items").EnumerateArray().Select(item => new PlanItem(item.GetProperty("exercise").GetString()!, item.GetProperty("sets").GetInt32(),
                item.GetProperty("reps").GetInt32(), item.GetProperty("kg").GetDouble(), item.GetProperty("rest_s").GetInt32())).ToList())).ToList());
}

public static class FitnessSetupEntries
{
    static string Day(DateOnly date) => date.ToString("yyyy-MM-dd", System.Globalization.CultureInfo.InvariantCulture);

    public static PendingFitness Profile(FitnessProfile profile, DateTimeOffset when, string? id = null) => new(id ?? PendingFitness.NewId(), "profile", when.ToUnixTimeSeconds(),
        JsonSerializer.Serialize(new Dictionary<string, object> { ["birth"] = Day(profile.Birth), ["sex"] = profile.Sex, ["height_cm"] = profile.HeightCm }));

    public static PendingFitness Setup(FitnessSetupChoices choices, DateTimeOffset when, string? id = null) => new(id ?? PendingFitness.NewId(), "setup", when.ToUnixTimeSeconds(),
        JsonSerializer.Serialize(new Dictionary<string, object> { ["days"] = choices.Days.OrderBy(day => day).ToList(),
            ["exercises"] = choices.Exercises.Where(group => group.Value.Count > 0).ToDictionary(group => group.Key, group => group.Value), ["devices"] = choices.Devices }));

    public static PendingFitness Goal(FitnessGoal goal, DateTimeOffset when, string? id = null)
    {
        var data = new Dictionary<string, object> { ["type"] = goal.Type, ["start"] = Day(goal.Start), ["end"] = Day(goal.End), ["start_kg"] = goal.StartKg };
        if (goal.TargetKg is { } target) data["target_kg"] = target;
        return new(id ?? PendingFitness.NewId(), "goal", when.ToUnixTimeSeconds(), JsonSerializer.Serialize(data));
    }

    public static PendingFitness Plan(PlanWeek week, DateTimeOffset when, string? id = null) => new(id ?? PendingFitness.NewId(), "plan", when.ToUnixTimeSeconds(),
        JsonSerializer.Serialize(new Dictionary<string, object>
        {
            ["week"] = Day(week.Monday),
            ["days"] = week.Days.Select(day => new { day = day.Day, type = day.TypeName, items = day.Items.Select(item => new { exercise = item.Exercise, sets = item.Sets, reps = item.Reps, kg = item.Kg, rest_s = item.RestSeconds }).ToList() }).ToList()
        }));
}
