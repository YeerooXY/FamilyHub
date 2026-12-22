using FamilyHub.Client.Core;

namespace FamilyHub.App.Components;

// Starting a workout: the recommended one, another one of the lifter's or the family's, or one they put together.
public partial class FitnessView
{
    TrainingWeek Training => TrainingWeek.Read(state!, entries, DateTimeOffset.Now);
    static DateOnly Today => DateOnly.FromDateTime(DateTime.Now);
    // The screen the choices were opened from, where Back returns to.
    string chooseFrom = "start", createFrom = "start";
    WorkoutDraft? draft;

    void Go(string name, string target, string? from = null)
    {
        if (name == "choose" && from is not null) chooseFrom = from;
        screen = name; focus = target; note = null;
    }

    void ChooseBack() => Go(chooseFrom, chooseFrom == "lift" ? "fit-switch-day" : "fit-start-choose");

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
        if (draft?.Saved is not null) draft = null;
        draft ??= new();
        createFrom = "start";
        Go("create", "fit-screen-title");
    }

    void EditWorkout(SavedWorkout workout)
    {
        if (draft?.Saved?.Id != workout.Id) draft = new(workout);
        createFrom = "choose";
        Go("create", "fit-screen-title");
    }

    void CreateBack()
    {
        var edited = draft?.Saved?.Id;
        // Leaving an edit drops it; a new workout stays as it is until it is saved.
        if (edited is not null) draft = null;
        Go(createFrom, edited is not null ? $"fit-choose-edit-{edited}" : "fit-start-create");
    }

    // A new workout opens for today, where it can start; an edited one returns to the choices.
    async Task WorkoutSaved(SavedWorkout workout)
    {
        var made = draft?.Saved is null;
        // Shown and kept on this device at once; the upload goes on behind it.
        var sending = StoreAsync(workout.Entry(DateTimeOffset.UtcNow));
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
        draft = null;
        Go("choose", "fit-screen-title");
        StateHasChanged();
        return true;
    }
}
