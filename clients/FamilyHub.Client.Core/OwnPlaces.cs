using System.Text.Json;

namespace FamilyHub.Client.Core;

/// <summary>What one place offers: its equipment, the exercises it allows and the weights that can be loaded.</summary>
public sealed record PlaceGear(IReadOnlyList<string> Equipment, IReadOnlyDictionary<string, IReadOnlyList<string>> Exercises,
    IReadOnlyDictionary<string, WeightLadder>? Ladders = null, KitInventory? Kit = null);

/// <summary>
/// The lifter's own places: a gym, home, and training with body weight only. Each keeps its own equipment, so choosing where to train
/// never changes what a place has (owner, 27 Dec 2026). Setups saved before this had one list; it becomes the place it looks like.
/// </summary>
public static class OwnPlaces
{
    public const string Gym = "gym", Home = "home", None = "none";

    /// <summary>
    /// Fills in the place trained at: it is saved once, as the lifter's own equipment, and only the others under their name. An older
    /// setup gets the place it looks like. Everything else stays as it is.
    /// </summary>
    public static FitnessSetupChoices Read(FitnessSetupChoices choices)
    {
        if (choices.Equipment is not { } equipment || choices.OwnId is { } known && (known == None || choices.Own?.ContainsKey(known) == true)) return choices;
        var id = choices.OwnId ?? (equipment.Count == 0 ? None : equipment.Any(item => item is "machine" or "legpress" or "smith" or "cable") ? Gym : Home);
        return choices with { OwnId = id, Own = id == None ? choices.Own : With(choices, id, GearOf(choices)) };
    }

    /// <summary>The place trained at: a family place's id, one of the own places, or null when none was ever chosen.</summary>
    public static string? Current(FitnessSetupChoices choices) => choices.PlaceId ?? Read(choices).OwnId;

    /// <summary>What a place has, or null while its equipment was never entered.</summary>
    public static PlaceGear? Gear(FitnessSetupChoices choices, string id) => id == None ? new([], BodyweightExercises()) : Read(choices).Own?.GetValueOrDefault(id);

    /// <summary>Saves what an own place has. The lifter's plan follows only when they train there.</summary>
    public static FitnessSetupChoices Keep(FitnessSetupChoices choices, string id, PlaceGear gear)
    {
        choices = Read(choices);
        choices = choices with { Own = With(choices, id, gear) };
        return choices.OwnId == id ? Apply(choices, gear) : choices;
    }

    /// <summary>Trains at an own place from now on, with the equipment saved for it.</summary>
    public static FitnessSetupChoices Choose(FitnessSetupChoices choices, string id) =>
        Gear(choices, id) is { } gear ? Apply(Read(choices) with { PlaceId = null, OwnId = id }, gear) : throw new ArgumentException("This place has no equipment yet.", nameof(id));

    public static PlaceGear GearOf(FitnessSetupChoices choices) => new(choices.Equipment ?? [], choices.Exercises, choices.Ladders, choices.Kit);

    static FitnessSetupChoices Apply(FitnessSetupChoices choices, PlaceGear gear) =>
        choices with { Equipment = gear.Equipment, Exercises = gear.Exercises, Ladders = gear.Ladders, Kit = gear.Kit };

    static Dictionary<string, PlaceGear> With(FitnessSetupChoices choices, string id, PlaceGear gear) =>
        new(choices.Own ?? new Dictionary<string, PlaceGear>()) { [id] = gear };

    static Dictionary<string, IReadOnlyList<string>> BodyweightExercises() => MuscleGroups.All.ToDictionary(group => group,
        group => (IReadOnlyList<string>)ExerciseCatalog.Available(group, []).Select(exercise => exercise.Id).ToList());

    internal static Dictionary<string, PlaceGear> ReadAll(JsonElement data) => data.EnumerateObject().ToDictionary(item => item.Name, item => new PlaceGear(
        item.Value.GetProperty("equipment").EnumerateArray().Select(name => name.GetString()!).ToList(),
        item.Value.GetProperty("exercises").EnumerateObject().ToDictionary(group => group.Name, group => (IReadOnlyList<string>)group.Value.EnumerateArray().Select(name => name.GetString()!).ToList()),
        item.Value.TryGetProperty("ladders", out var ladders) ? FitnessState.ReadLadders(ladders) : null,
        item.Value.TryGetProperty("kit", out var kit) ? FitnessState.ReadKit(kit) : null));
}
