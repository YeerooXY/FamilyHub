using FamilyHub.Client.Core;

namespace FamilyHub.App.Components;

// Starting a workout: the recommended one, another one of the lifter's or the family's, or one they put together.
public partial class FitnessView
{
    TrainingWeek Training => TrainingWeek.Read(state!, entries, DateTimeOffset.Now);
    static DateOnly Today => DateOnly.FromDateTime(DateTime.Now);
    // Home, the three choices, one of them, the workout: Back always goes one step up. Only an edit goes back to the choices it was opened from.
    string createFrom = "start";
    WorkoutDraft? draft;
    // What the lifter was in the middle of, kept on this device.
    WorkoutMemory memory = null!;

    FitnessState Remembered(FitnessState fresh)
    {
        memory.Restore(fresh);
        fresh.TodayChanged = () => memory.Remember(fresh);
        return fresh;
    }

    // Another workout than the recommended one, chosen for today.
    (string Label, PlanDay Day)? ChosenToday
    {
        get
        {
            if (state!.OtherDay is { } other && other.Date == Today) return (other.Label, other.Day);
            var training = Training;
            return state.Picked is { } picked && picked.Date == Today && training.Index != training.Recommended ? (FitnessText.Day(L, training.Day), training.Day) : null;
        }
    }

    void Go(string name, string target) { screen = name; focus = target; note = null; }

    Task LiftBack()
    {
        if (testing) return OpenTile(("muscles", "fit-tile-muscles"));
        opener = "fit-tile-lift";
        Go("start", ChosenToday is null ? "fit-start-recommended" : "fit-start-continue");
        return Task.CompletedTask;
    }

    void Recommended()
    {
        (state!.OtherDay, state.Picked) = (null, null);
        Go("lift", "fit-screen-title");
    }

    void Choose((string Label, WorkoutChoice Choice) chosen)
    {
        if (chosen.Choice.PlanDay is { } day) (state!.OtherDay, state.Picked) = (null, (Today, day));
        else (state!.OtherDay, state.Picked) = ((Today, chosen.Label, chosen.Choice.Day), null);
        Go("lift", "fit-screen-title");
    }

    void Create()
    {
        draft = memory.Resume();
        createFrom = "start";
        Go("create", "fit-screen-title");
    }

    // Throwing one draft away opens an empty one, or the other unsaved one when there are two.
    void FreshWorkout() { memory.Drop(draft); Create(); }

    void EditWorkout(SavedWorkout workout)
    {
        draft = memory.Edit(workout);
        createFrom = "choose";
        Go("create", "fit-screen-title");
    }

    void CreateBack()
    {
        // What was put together stays, and Create on the start screen opens it again.
        memory.Write();
        Go(createFrom, createFrom == "choose" && draft?.Saved is { } edited ? $"fit-choose-edit-{edited.Id}" : "fit-start-create");
    }

    // A new workout opens for today, where it can start; an edited one returns to the choices.
    async Task WorkoutSaved(SavedWorkout workout)
    {
        var made = draft?.Saved is null;
        // Shown and kept on this device at once; the upload goes on behind it.
        var sending = StoreAsync(workout.Entry(DateTimeOffset.UtcNow));
        memory.Drop(draft);
        draft = null;
        var day = workout.For((int)(DateTime.Now.DayOfWeek + 6) % 7, state!.Choices!, Training.Maxes, Training.Context);
        if (made || state.OtherDay is { } other && other.Date == Today && other.Label == workout.Name) (state.OtherDay, state.Picked) = ((Today, workout.Name, day), null);
        Go(made ? "lift" : "choose", made ? "fit-screen-title" : $"fit-choose-own-{workout.Id}");
        StateHasChanged();
        await sending;
    }

    async Task<bool> RemoveWorkout(SavedWorkout workout)
    {
        if (!await DeleteAsync(workout.Id, "workout_remove_failed")) return false;
        memory.Drop(draft);
        draft = null;
        Go("choose", "fit-screen-title");
        StateHasChanged();
        return true;
    }
}
