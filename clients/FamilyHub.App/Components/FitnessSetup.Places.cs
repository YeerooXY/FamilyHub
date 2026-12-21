using FamilyHub.Client.Core;
using Microsoft.AspNetCore.Components;

namespace FamilyHub.App.Components;

public partial class FitnessSetup
{
    string? placeId;
    string placeName = "";
    long placeRevision;
    bool placeEditing;
    FitnessPlace? savedPlace;

    bool EditEquipment => placeId is null || placeEditing;
    IEnumerable<string> EquipmentSteps => EditEquipment ? ["gear", .. LadderSteps, .. (owned.Contains("machine") ? new[] { "machines" } : [])] : [];

    void UsePreset(string[] items) { owned.Clear(); machines.Clear(); foreach (var item in items.Where(item => item != "legpress")) owned.Add(item); FillKit(items.Contains("machine")); error = null; }
    void ToggleEquipment(string id)
    {
        Toggle(owned, id);
        if (id == "machine" && !owned.Contains(id)) { machines.Clear(); owned.Remove("legpress"); }
        SyncBars(); RebuildKit(); error = null;
    }

    void ChoosePlace(string? id)
    {
        placeEditing = false;
        var selected = State.Places.FirstOrDefault(place => place.Id == id);
        placeId = selected?.Id;
        var personal = State.PersonalChoices ?? (ChoicesNow(Days) with { Equipment = [], Ladders = null, Kit = null });
        LoadEquipment(selected?.Apply(personal) ?? personal);
        error = null;
    }

    // One's own equipment from a preset card: leaves any family place.
    void UsePersonal(string[] items) { placeId = null; placeEditing = false; UsePreset(items); }

    void NewPlace()
    {
        if (!State.FamilyAvailable) return;
        placeId = PendingFitness.NewId(); placeName = ""; placeRevision = 0; placeEditing = true;
        pending = "fit-place-name";
    }

    void EditPlace()
    {
        if (!State.FamilyAvailable || State.Places.FirstOrDefault(place => place.Id == placeId) is not { } place) return;
        placeName = place.Name; placeRevision = place.Revision; placeEditing = true;
        pending = "fit-place-name";
    }

    async Task<bool> SavePlace(DateTimeOffset now)
    {
        if (!placeEditing || placeId is null) return true;
        var equipment = ChoicesNow(Days) with
        {
            Exercises = MuscleGroups.All.ToDictionary(group => group, group => (IReadOnlyList<string>)ExerciseCatalog.Available(group, owned)
                .Where(exercise => !IsMachine(exercise) || machines.Contains(exercise.Id)).Select(exercise => exercise.Id).ToList())
        };
        var entry = FitnessPlace.Entry(placeId, placeName, equipment, now);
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

    FitnessSetupChoices ChoicesForProfile(IReadOnlyList<int> days)
    {
        var current = ChoicesNow(days) with { PlaceId = placeId, Favourites = State.Choices?.Favourites };
        if (placeId is null && (Section is null or "equipment" || State.PersonalChoices is null)) return current;
        // A shared choice keeps the lifter's own equipment for when they switch back.
        var personal = State.PersonalChoices ?? new FitnessSetupChoices(days,
            MuscleGroups.All.ToDictionary(group => group, group => (IReadOnlyList<string>)ExerciseCatalog.Available(group, []).Select(exercise => exercise.Id).ToList()), [], []);
        return personal with { Days = days, Devices = current.Devices, Strength = current.Strength, Favourites = current.Favourites, PlaceId = placeId };
    }

    FitnessSetupChoices EffectiveChoices(FitnessSetupChoices personal) =>
        (savedPlace ?? State.Places.FirstOrDefault(place => place.Id == placeId))?.Apply(personal) ?? personal;
}
