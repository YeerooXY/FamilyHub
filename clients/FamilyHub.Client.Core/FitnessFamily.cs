using System.Text.Json;

namespace FamilyHub.Client.Core;

public sealed record FitnessPlace(string Id, long Revision, string Name, IReadOnlyList<string> Equipment,
    IReadOnlyDictionary<string, IReadOnlyList<string>> Exercises, IReadOnlyDictionary<string, WeightLadder>? Ladders, KitInventory? Kit)
{
    public FitnessSetupChoices Apply(FitnessSetupChoices personal) => personal with
    {
        Equipment = Equipment, Exercises = Exercises, Ladders = Ladders, Kit = Kit, PlaceId = Id
    };

    public static FitnessPlace Read(FitnessEntry entry)
    {
        var data = entry.Data;
        return new(entry.Id, entry.At, data.GetProperty("name").GetString()!,
            data.GetProperty("equipment").EnumerateArray().Select(item => item.GetString()!).ToList(),
            data.GetProperty("exercises").EnumerateObject().ToDictionary(group => group.Name,
                group => (IReadOnlyList<string>)group.Value.EnumerateArray().Select(item => item.GetString()!).ToList()),
            data.TryGetProperty("ladders", out var ladders) ? FitnessState.ReadLadders(ladders) : null,
            data.TryGetProperty("kit", out var kit) ? FitnessState.ReadKit(kit) : null);
    }

    public static PendingFitness Entry(string id, string name, FitnessSetupChoices equipment, DateTimeOffset now)
    {
        var setup = JsonSerializer.Deserialize<Dictionary<string, JsonElement>>(FitnessSetupEntries.Setup(equipment, now).DataJson)!;
        var data = setup.Where(item => item.Key is "equipment" or "exercises" or "ladders" or "kit").ToDictionary(item => item.Key, item => item.Value);
        data["name"] = JsonSerializer.SerializeToElement(name.Trim());
        return new(id, "place", now.ToUnixTimeSeconds(), JsonSerializer.Serialize(data));
    }
}

public sealed record FamilyWorkoutDay(string Author, int Day, DayType Type, IReadOnlyList<string> Exercises)
{
    public static IReadOnlyList<FamilyWorkoutDay> Read(IEnumerable<FitnessEntry> entries) => entries.Where(entry => entry.Kind == "family-days" && entry.Author is not null)
        .SelectMany(entry => entry.Data.GetProperty("days").EnumerateArray().Select(day => new FamilyWorkoutDay(entry.Author!, day.GetProperty("day").GetInt32(),
            Enum.Parse<DayType>(day.GetProperty("type").GetString()!, true), day.GetProperty("exercises").EnumerateArray().Select(item => item.GetString()!).ToList()))).ToList();

    public static bool Available(Exercise exercise, FitnessSetupChoices choices, PlanContext? context) =>
        (context?.Offers(exercise) ?? true) && (!exercise.Required.Any(id => id is "machine" or "legpress") || choices.Equipment is null ||
            choices.Exercises.Values.Any(ids => ids.Contains(exercise.Id)));

    /// <summary>
    /// A workout made for someone else, or for another place, with this lifter's weights. An exercise they cannot do here, or that
    /// does not suit them, is swapped for the closest one (<see cref="PlanItem.InsteadOf"/>); it is left out only when the muscle
    /// group has nothing else.
    /// </summary>
    public static PlanDay ForLifter(int day, DayType type, IEnumerable<string> ids, FitnessSetupChoices choices,
        IReadOnlyDictionary<string, double> maxes, PlanContext? context, bool maxChecks)
    {
        if (type == DayType.Max) type = DayType.Hypertrophy; // a max check is for the lifter it was planned for
        return new(day, type, Fitted(ids, choices, context, exercise => PlanEngine.Item(exercise, type, maxes, context),
            exercise => PlanEngine.Fits(exercise, type, maxes, context)));
    }

    /// <summary>The exercises as the lifter can do them: each available one stays, the others are swapped. With
    /// <paramref name="fits"/>, so is one whose lightest weight is too heavy (an empty 20 kg bar for a 17 kg row).</summary>
    public static List<PlanItem> Fitted(IEnumerable<string> ids, FitnessSetupChoices choices, PlanContext? context, Func<Exercise, PlanItem> item,
        Func<Exercise, bool>? fits = null)
    {
        var wanted = ids.Distinct().Select(ExerciseCatalog.Find).OfType<Exercise>().ToList();
        var taken = wanted.Where(exercise => Available(exercise, choices, context) && fits?.Invoke(exercise) != false).Select(exercise => exercise.Id).ToHashSet();
        // A swap can be an exercise further down the list that is itself too heavy here, so what stays is settled before the swaps.
        var stays = taken.ToHashSet();
        var items = new List<PlanItem>();
        foreach (var exercise in wanted)
        {
            if (stays.Contains(exercise.Id)) { items.Add(item(exercise)); continue; }
            if (ExerciseFit.Substitute(exercise, choices, context, taken, fits) is not { } other) continue;
            taken.Add(other.Id);
            items.Add(item(other) with { InsteadOf = exercise.Id });
        }
        return items;
    }
}
