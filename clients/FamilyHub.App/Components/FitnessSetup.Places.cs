using FamilyHub.Client.Core;
using Microsoft.AspNetCore.Components;

namespace FamilyHub.App.Components;

/// <summary>Where the lifter trains and what is there: the place picked in the first setup, and one place edited later (Section "place").</summary>
public partial class FitnessSetup
{
    public const string NewPlace = "new";

    /// <summary>The place to edit: gym, home, a family place's id, or <see cref="NewPlace"/>.</summary>
    [Parameter] public string? Place { get; set; }
    /// <summary>Saving the place also starts training there.</summary>
    [Parameter] public bool TrainHere { get; set; }

    string? placeId;
    string ownId = OwnPlaces.None;
    string placeName = "";
    long placeRevision;
    FitnessPlace? savedPlace;

    bool FamilyPlace => Section == "place" && Place is not (OwnPlaces.Gym or OwnPlaces.Home);
    string Heading => Section != "place" ? L[Phases[PhaseOf(Step)]].Value : FamilyPlace ? placeName.Trim() is { Length: > 0 } name ? name : L["New family place"].Value : L[Place == OwnPlaces.Gym ? "Gym" : "Home (place)"].Value;

    IEnumerable<string> GearSteps => ["gear", .. LadderSteps, .. (owned.Contains("machine") ? new[] { "machines" } : [])];
    // A family place already has its equipment, and body weight needs none.
    IEnumerable<string> EquipmentSteps => placeId is null && ownId != OwnPlaces.None ? GearSteps : [];

    void UsePreset(string id)
    {
        owned.Clear(); machines.Clear();
        foreach (var item in EquipmentCatalog.Presets.First(preset => preset.Id == id).Items.Where(item => item != "legpress")) owned.Add(item);
        FillKit(id == OwnPlaces.Gym);
    }

    void ToggleEquipment(string id)
    {
        Toggle(owned, id);
        if (id == "machine" && !owned.Contains(id)) { machines.Clear(); owned.Remove("legpress"); }
        SyncBars(); RebuildKit(); error = null;
    }

    // The first setup: a family place brings its own equipment, an own place starts from a usual list. The same place again keeps the answers.
    void ChoosePlace(string id)
    {
        error = null;
        if (id == (placeId ?? ownId)) return;
        placeId = State.Places.FirstOrDefault(place => place.Id == id)?.Id;
        ownId = placeId is null ? id : OwnPlaces.None;
        UsePreset(ownId);
    }

    void LoadPlace()
    {
        placeId = null;
        var mine = State.PersonalChoices ?? State.Choices!;
        if (!FamilyPlace)
        {
            ownId = Place!;
            if (OwnPlaces.Gear(mine, ownId) is { } gear) LoadEquipment(mine with { Equipment = gear.Equipment, Exercises = gear.Exercises, Ladders = gear.Ladders, Kit = gear.Kit });
            else UsePreset(ownId);
            return;
        }
        var place = State.Places.FirstOrDefault(item => item.Id == Place);
        placeId = place?.Id ?? PendingFitness.NewId();
        placeName = place?.Name ?? ""; placeRevision = place?.Revision ?? 0;
        LoadEquipment(place?.Apply(mine) ?? mine with { Equipment = [], Exercises = new Dictionary<string, IReadOnlyList<string>>(), Ladders = null, Kit = null });
    }

    async Task<bool> SavePlace(DateTimeOffset now)
    {
        var mine = State.PersonalChoices ?? State.Choices!;
        var here = TrainHere || OwnPlaces.Current(mine) == (placeId ?? ownId);
        if (FamilyPlace)
        {
            if (!await SaveFamilyPlace(now)) return false;
            if (!here) return true;
            mine = OwnPlaces.Read(mine) with { PlaceId = placeId };
        }
        else
        {
            mine = OwnPlaces.Keep(mine, ownId, OwnPlaces.GearOf(ChoicesNow(mine.Days)));
            if (TrainHere) mine = OwnPlaces.Choose(mine, ownId);
        }
        return await Save(FitnessSetupEntries.Setup(mine, now, State.Ids.GetValueOrDefault(FitnessState.SetupKind)))
            && (!here || await SavePlan(savedPlace?.Apply(mine) ?? mine, State.Target?.Type ?? "strength", now));
    }

    async Task<bool> SaveFamilyPlace(DateTimeOffset now)
    {
        var equipment = ChoicesNow(Days) with
        {
            Exercises = MuscleGroups.All.ToDictionary(group => group, group => (IReadOnlyList<string>)ExerciseCatalog.Available(group, owned)
                .Where(exercise => !IsMachine(exercise) || machines.Contains(exercise.Id)).Select(exercise => exercise.Id).ToList())
        };
        var entry = FitnessPlace.Entry(placeId!, placeName, equipment, now);
        try
        {
            using var timeout = new CancellationTokenSource(TimeSpan.FromSeconds(8));
            await Session.Api!.SaveFitnessPlaceAsync(entry, placeRevision, timeout.Token);
            placeRevision = Math.Max(entry.At, placeRevision + 1);
            savedPlace = FitnessPlace.Read(entry.ToEntry() with { At = placeRevision });
            return true;
        }
        catch (FamilyHubApiException conflict) when (conflict.StatusCode == 409)
        {
            // Someone else saved this place first: take their revision, so Save again keeps these choices on purpose.
            try
            {
                using var timeout = new CancellationTokenSource(TimeSpan.FromSeconds(8));
                var latest = (await Session.Api!.GetFitnessFamilyAsync(timeout.Token)).FirstOrDefault(item => item.Kind == "place" && item.Id == placeId);
                placeRevision = latest?.At ?? placeRevision;
                error = "This place changed on another device. Save again to keep your choices.";
            }
            catch (Exception failure) { Session.Report("fitness", "place_reload_failed", failure); error = "Could not save the place. Check your connection and try again."; }
            return false;
        }
        catch (Exception failure)
        {
            Session.Report("fitness", "place_save_failed", failure);
            error = "Could not save the place. Check your connection and try again.";
            return false;
        }
    }

    // What the profile saves: the whole first setup, or the days, devices and strength answers changed in a later part.
    FitnessSetupChoices ChoicesForProfile(IReadOnlyList<int> days)
    {
        var current = ChoicesNow(days);
        if (Editing && State.PersonalChoices is { } personal)
            return personal with { Days = days, Devices = current.Devices, Strength = current.Strength };
        current = current with { PlaceId = placeId, OwnId = ownId, Favourites = State.Choices?.Favourites };
        return ownId == OwnPlaces.None ? OwnPlaces.Choose(current, ownId) with { PlaceId = placeId } : OwnPlaces.Keep(current, ownId, OwnPlaces.GearOf(current));
    }

    FitnessSetupChoices EffectiveChoices(FitnessSetupChoices personal) => State.Places.FirstOrDefault(place => place.Id == personal.PlaceId)?.Apply(personal) ?? personal;
}
