using FamilyHub.Client.Core;

namespace FamilyHub.App.Components;

public partial class FitnessLift
{
    bool choosingDay;
    PlanDay RecommendedDay => week.Days[CalendarIndex];
    (DateOnly Date, string Label, PlanDay Day)? Other => State.OtherDay is { } selected && selected.Date == Date ? selected : null;

    void RefreshOther()
    {
        if (Other is not { } alternative) return;
        var refreshed = FamilyWorkoutDay.ForLifter(alternative.Day.Day, alternative.Day.Type, alternative.Day.Items.Select(item => item.InsteadOf ?? item.Exercise), State.Choices!, maxes, Context, Athlete.MaxChecks);
        State.OtherDay = refreshed.Items.Count > 0 ? (Date, alternative.Label, refreshed) : null;
    }

    void ChooseOther((string Label, PlanDay Day) choice)
    {
        State.OtherDay = (Date, choice.Label, choice.Day);
        ResetSelection();
    }

    void Recommend()
    {
        State.OtherDay = null; State.Picked = null; dayIndex = null;
        ResetSelection();
    }

    void ResetSelection()
    {
        open = null; panelOpen = false;
        (workoutStarted, pausedSoFar, kcalSoFar, restUntil) = (null, 0, 0, null);
        done.Clear(); done.UnionWith(WorkoutRecents.DoneOn(Entries, Planned, Date));
    }
}
