using System.Text.Json;
using FamilyHub.Client.Core;

/// <summary>Shared workout places and other family members' days, trained with the lifter's own weights.</summary>
internal static class FitnessFamilyChecks
{
    public static int Run()
    {
        var checks = 0;
        void Check(bool value, string message) { if (!value) throw new Exception(message); checks++; }
        static IReadOnlyDictionary<string, IReadOnlyList<string>> Chest(params string[] ids) => new Dictionary<string, IReadOnlyList<string>> { ["chest"] = ids };
        var now = new DateTimeOffset(2026, 12, 21, 10, 0, 0, TimeSpan.Zero);
        var today = new DateOnly(2026, 12, 21);
        var id = new string('a', 32);

        // A place carries equipment, exercises and weights only: never days, devices, strength answers or favourites.
        var gym = new FitnessSetupChoices([0], Chest("bench-press", "machine-chest-press", "push-up"), ["phone"], ["barbell", "bench", "machine", "rack"],
            Strength: new Dictionary<string, int> { ["push"] = 3 }, Kit: new(20, new Dictionary<double, int> { [10] = 4 }, new Dictionary<double, int>()), Favourites: ["bench-press"]);
        var entry = FitnessPlace.Entry(id, "  Home gym ", gym, now);
        var keys = JsonDocument.Parse(entry.DataJson).RootElement.EnumerateObject().Select(item => item.Name).Order(StringComparer.Ordinal).ToList();
        Check(entry.Kind == "place" && keys.SequenceEqual(["equipment", "exercises", "kit", "name"]), "A place saves only its equipment, got " + string.Join(",", keys));
        var place = FitnessPlace.Read(entry.ToEntry());
        Check(place is { Name: "Home gym", Revision: > 0 } && place.Equipment.Contains("barbell") && place.Kit?.Plates[10] == 4, "A place reads back with its name and weights");

        // A member at the place keeps their own list, days and strength; the place supplies what can be trained.
        var personal = new FitnessSetupChoices([0, 2], Chest("push-up"), ["watch"], [], Strength: new Dictionary<string, int> { ["push"] = 1 }, Favourites: ["push-up"], PlaceId: id);
        var state = FitnessState.From([FitnessSetupEntries.Setup(personal, now).ToEntry()]);
        Check(state.Choices is { PlaceId: not null, Equipment.Count: 0 }, "Before the places load, the member's own list applies");
        state.ApplyFamily([entry.ToEntry()], true);
        var choices = state.Choices!;
        Check(choices.Equipment!.Contains("barbell") && choices.Days.SequenceEqual([0, 2]) && choices.Strength!["push"] == 1 && choices.Favourites!.SequenceEqual(["push-up"]) && choices.PlaceId == id,
            "The place's equipment joins the member's own days, strength and favourites");
        Check(state.PersonalChoices!.Equipment!.Count == 0 && state.FamilyAvailable && state.Places.Count == 1, "The own list stays for switching back");
        var saved = FitnessSetupEntries.Setup(state.PersonalChoices!, now).ToEntry().Data;
        Check(saved.GetProperty("place").GetString() == id && saved.GetProperty("equipment").GetArrayLength() == 0, "A member's setup saves the place and their own list");

        // Changing the place once changes every member's equipment.
        var edited = FitnessPlace.Entry(id, "Home gym", gym with { Equipment = ["bench", "dumbbell"], Exercises = Chest("push-up"), Kit = null }, now.AddMinutes(1));
        var other = FitnessState.From([FitnessSetupEntries.Setup(personal with { Days = [1] }, now).ToEntry()]);
        foreach (var member in new[] { state, other }) member.ApplyFamily([edited.ToEntry()], true);
        Check(new[] { state, other }.All(member => member.Choices!.Equipment!.SequenceEqual(["bench", "dumbbell"])), "An edited place reaches every member");
        var mine = FitnessState.From([FitnessSetupEntries.Setup(personal with { PlaceId = null, Equipment = ["mat"] }, now).ToEntry()]);
        mine.ApplyFamily([edited.ToEntry()], true);
        Check(mine.Choices!.Equipment!.SequenceEqual(["mat"]), "A member with their own list is not moved to a place");

        // Own places (owner, 27 Dec 2026): each keeps its equipment while the lifter trains somewhere else.
        var allGym = EquipmentCatalog.Presets.First(preset => preset.Id == "gym").Items;
        IReadOnlyDictionary<string, IReadOnlyList<string>> All(string[] items) => MuscleGroups.All.ToDictionary(group => group, group => (IReadOnlyList<string>)ExerciseCatalog.Available(group, [.. items]).Select(exercise => exercise.Id).ToList());
        var kit = new KitInventory(20, new Dictionary<double, int> { [1.25] = 4, [2.5] = 4, [5] = 4, [10] = 4, [20] = 6 }, Enumerable.Range(1, 20).ToDictionary(n => n * 2.0, _ => 2));
        FitnessSetupChoices Reload(FitnessSetupChoices choices, out int size)
        {
            var written = FitnessSetupEntries.Setup(choices, now); size = System.Text.Encoding.UTF8.GetByteCount(written.DataJson);
            return FitnessState.From([written.ToEntry()]).PersonalChoices!;
        }
        var before = new FitnessSetupChoices([0, 2], All(allGym), ["watch"], allGym, Kit: kit);
        Check(OwnPlaces.Current(before) == "gym" && OwnPlaces.Gear(before, "home") is null, "An older setup with machines is the lifter's gym, and home was never entered");
        Check(OwnPlaces.Current(before with { Equipment = ["mat"] }) == "home" && OwnPlaces.Current(before with { Equipment = [] }) == "none", "An older setup without machines is home, an empty one body weight");
        string[] homeItems = ["dumbbell", "bench", "mat"];
        var twoPlaces = Reload(OwnPlaces.Keep(before, "home", new(homeItems, All(homeItems), Kit: kit)), out var bytes);
        Check(twoPlaces.Equipment!.SequenceEqual(allGym) && OwnPlaces.Gear(twoPlaces, "home")!.Equipment.SequenceEqual(homeItems), "Entering home leaves the gym and the plan alone");
        Check(bytes < 7000, $"A full gym and a home fit the server's 8 KB, got {bytes}");
        var atHome = Reload(OwnPlaces.Choose(twoPlaces, "home"), out _);
        Check(atHome.Equipment!.SequenceEqual(homeItems) && atHome.Days.SequenceEqual([0, 2]) && atHome.Kit!.Dumbbells.Count == 20, "Choosing home trains with its equipment and keeps the days");
        var bodyweight = Reload(OwnPlaces.Choose(atHome, "none"), out _);
        Check(bodyweight.Equipment!.Count == 0 && bodyweight.Exercises.Values.Any(ids => ids.Count > 0), "Body weight has exercises without equipment");
        var again = Reload(OwnPlaces.Choose(bodyweight, "gym"), out _);
        Check(again.Equipment!.SequenceEqual(allGym) && again.Kit!.Plates[20] == 6 && OwnPlaces.Gear(again, "home")!.Equipment.SequenceEqual(homeItems), "Back at the gym everything entered is still there");
        var atFamily = Reload(again with { PlaceId = id }, out _);
        Check(OwnPlaces.Current(atFamily) == id && OwnPlaces.Gear(atFamily, "gym")!.Equipment.Count == allGym.Length, "Training at a family place keeps the own places");
        Check(OwnPlaces.Current(OwnPlaces.Choose(atFamily, "home")) == "home", "An own place leaves the family place");
        Check(OwnPlaces.Keep(atHome, "home", new(["mat"], All(["mat"]))).Equipment!.SequenceEqual(["mat"]), "Changing the place trained at changes the plan's equipment");

        // Another member's day: their exercises, the lifter's weights, and a swap for what the lifter's place cannot do.
        var shared = new FitnessEntry("b", "family-days", 1, JsonSerializer.SerializeToElement(new { days = new[] { new { day = 3, type = "max", exercises = new[] { "bench-press", "pec-deck", "push-up" } } } }), "anna");
        var days = FamilyWorkoutDay.Read([shared, entry.ToEntry()]);
        Check(days is [{ Author: "anna", Day: 3, Type: DayType.Max, Exercises.Count: 3 }], "Family days read only the family-days entries");
        var lifter = FitnessState.From([FitnessSetupEntries.Setup(personal, now).ToEntry()]);
        lifter.ApplyFamily([entry.ToEntry()], true);
        var atGym = lifter.Choices!;
        PlanDay Borrowed(double benchMax) => FamilyWorkoutDay.ForLifter(0, days[0].Type, days[0].Exercises, atGym, new Dictionary<string, double> { ["bench-press"] = benchMax }, atGym.Context, maxChecks: false);
        var strong = Borrowed(80);
        Check(strong.Type == DayType.Hypertrophy, "A lifter without max checks trains a borrowed max day as normal sets");
        Check(strong.Items.Select(item => item.Exercise).SequenceEqual(["bench-press", "machine-chest-press", "push-up"]) && strong.Items[1].InsteadOf == "pec-deck", "A machine the place does not have is swapped for one it has, got " + string.Join(",", strong.Items.Select(item => item.Exercise)));
        var bench = ExerciseCatalog.Find("bench-press")!;
        Check(strong.Items[0].Kg > 0 && atGym.Context!.LadderFor(bench).Weights.Contains(strong.Items[0].Kg), "A borrowed lift lands on weights the place can load, got " + strong.Items[0]);
        Check(Borrowed(40).Items[0].Kg < strong.Items[0].Kg, "A borrowed lift follows the lifter's own estimate");

        // This week's saved plan swaps what the place lost, and an emptied day is planned again from the place.
        lifter.Person = new(new DateOnly(1990, 1, 1), "female", 165);
        lifter.Target = new("strength", today.AddDays(-7), today.AddDays(60), 70, null);
        lifter.Week = new(PlanEngine.MondayOf(today), [new(0, DayType.Hypertrophy, [new("pec-deck", 3, 10, 30, 90), new("push-up", 3, 10, 0, 60)]), new(1, DayType.Rest, [])]);
        var week = MusclePlan.Current(lifter, today, new Dictionary<string, double>(), atGym.Context);
        Check(week.Days[0].Items.Select(item => item.Exercise).SequenceEqual(["bench-press", "push-up"]) && week.Days[0].Items[0].InsteadOf == "pec-deck" && week.Days[1].Type == DayType.Rest, "A saved day swaps an exercise the place cannot do, got " + string.Join(",", week.Days[0].Items.Select(item => item.Exercise)));
        return checks;
    }
}
