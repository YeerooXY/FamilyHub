using System.Text.Json;

namespace FamilyHub.Client.Core;

/// <summary>
/// What the lifter was in the middle of, kept on this device so closing the app loses nothing: the workout chosen for today with
/// its changes, a new workout that is not saved yet and a saved one with unsaved changes.
/// </summary>
public sealed class WorkoutMemory(string path)
{
    sealed record Chosen(DateOnly Date, string? Label, PlanDay? Day, int? PlanDay);
    sealed record Draft(string Name, bool Shared, List<string> Exercises, SavedWorkout? Saved);
    sealed record Kept(Chosen? Today, Draft? Made, Draft? Edited, bool EditedLast);

    WorkoutDraft? made, edited;
    bool editedLast;
    string written = "";

    public (DateOnly Date, string Label, PlanDay Day)? OtherDay { get; private set; }
    public (DateOnly Date, int Day)? Picked { get; private set; }

    /// <summary>The unsaved workout worked on last, null when there is none.</summary>
    public WorkoutDraft? Unfinished => editedLast ? Started(edited) ?? Started(made) : Started(made) ?? Started(edited);

    static WorkoutDraft? Started(WorkoutDraft? draft) => draft is { Changed: true } ? draft : null;

    /// <summary>The unsaved workout to go on with, or an empty one.</summary>
    public WorkoutDraft Resume()
    {
        if (Unfinished is { } draft) { editedLast = ReferenceEquals(draft, edited); return draft; }
        editedLast = false;
        return made = new();
    }

    /// <summary>A saved workout opened for changes; unsaved changes to the same one are still there.</summary>
    public WorkoutDraft Edit(SavedWorkout workout)
    {
        editedLast = true;
        return edited is not null && edited.Saved?.Id == workout.Id ? edited : edited = new(workout);
    }

    /// <summary>Forgets a draft that was saved, removed or thrown away.</summary>
    public void Drop(WorkoutDraft? draft)
    {
        if (ReferenceEquals(draft, made)) made = null;
        if (ReferenceEquals(draft, edited)) edited = null;
        Write();
    }

    /// <summary>Keeps the workout chosen for today, with the changes made to it.</summary>
    public void Remember(FitnessState state)
    {
        (OtherDay, Picked) = (state.OtherDay, state.Picked);
        Write();
    }

    public void Restore(FitnessState state) => (state.OtherDay, state.Picked) = (OtherDay, Picked);

    public static WorkoutMemory Load(string path, DateOnly today)
    {
        var memory = new WorkoutMemory(path);
        try
        {
            if (!File.Exists(path) || JsonSerializer.Deserialize<Kept>(File.ReadAllText(path)) is not { } kept) return memory;
            if (kept.Today is { } chosen && chosen.Date == today)
            {
                if (chosen.Day is { Items.Count: > 0 } day && day.Items.All(item => Known(item.Exercise))) memory.OtherDay = (chosen.Date, chosen.Label ?? "", day);
                else if (chosen.PlanDay is { } planned) memory.Picked = (chosen.Date, planned);
            }
            (memory.made, memory.edited, memory.editedLast) = (Read(kept.Made), Read(kept.Edited), kept.EditedLast);
        }
        catch (Exception unreadable) when (unreadable is JsonException or IOException or UnauthorizedAccessException or NotSupportedException) { }
        return memory;
    }

    static bool Known(string? id) => id is not null && ExerciseCatalog.Find(id) is not null;

    static WorkoutDraft? Read(Draft? kept)
    {
        if (kept is null) return null;
        var draft = new WorkoutDraft(kept.Saved) { Name = kept.Name ?? "", Shared = kept.Shared };
        draft.Exercises.Clear();
        draft.Exercises.AddRange((kept.Exercises ?? []).Where(Known).Take(SavedWorkout.MostExercises));
        return draft;
    }

    static Draft? Keep(WorkoutDraft? draft) => Started(draft) is { } started ? new(started.Name, started.Shared, started.Exercises, started.Saved) : null;

    /// <summary>Writes the file when something changed. A full or locked disk only costs the reminder.</summary>
    public void Write()
    {
        var chosen = OtherDay is { } other ? new Chosen(other.Date, other.Label, other.Day, null) : Picked is { } picked ? new Chosen(picked.Date, null, null, picked.Day) : null;
        var text = JsonSerializer.Serialize(new Kept(chosen, Keep(made), Keep(edited), editedLast));
        if (text == written) return;
        try
        {
            Directory.CreateDirectory(Path.GetDirectoryName(Path.GetFullPath(path))!);
            File.WriteAllText(path + ".tmp", text);
            File.Move(path + ".tmp", path, overwrite: true);
            written = text;
        }
        catch (Exception failed) when (failed is IOException or UnauthorizedAccessException) { }
    }
}
