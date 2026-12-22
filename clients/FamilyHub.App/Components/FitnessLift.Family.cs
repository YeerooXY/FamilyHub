using FamilyHub.Client.Core;

namespace FamilyHub.App.Components;

public partial class FitnessLift
{
    // Another workout chosen for today (FitnessChoose). It stays as chosen and changed, unless the equipment changed since.
    (DateOnly Date, string Label, PlanDay Day)? Other => State.OtherDay is { } selected && selected.Date == Date ? selected : null;

    void RefreshOther()
    {
        if (Other is not { } alternative || alternative.Day.Items.All(item => ExerciseCatalog.Find(item.Exercise) is { } exercise && FamilyWorkoutDay.Available(exercise, State.Choices!, Context))) return;
        var refreshed = FamilyWorkoutDay.ForLifter(alternative.Day.Day, alternative.Day.Type, alternative.Day.Items.Select(item => item.InsteadOf ?? item.Exercise), State.Choices!, maxes, Context, Athlete.MaxChecks);
        State.OtherDay = refreshed.Items.Count > 0 ? (Date, alternative.Label, refreshed) : null;
    }
}
