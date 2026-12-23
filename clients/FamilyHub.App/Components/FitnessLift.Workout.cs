using FamilyHub.Client.Core;

namespace FamilyHub.App.Components;

// The running workout's helpers: the heart rate step before the first exercise, the overview rows and the next exercise's name.
public partial class FitnessLift
{
    bool heartStep, heartPassed;
    Task HeartDone() { heartStep = false; heartPassed = true; return StartNext(); }
    void HeartBack() { heartStep = false; focusNext = "fit-start-day"; }

    IReadOnlyList<WorkoutOverviewRow> OverviewOf(PlanItem current) => WorkoutOverview.Rows(Today.Items, current, done,
        LiftLogs.Where(log => DateOnly.FromDateTime(log.When.LocalDateTime) == DateOnly.FromDateTime(DateTime.Now)), Language.Culture, L["{0} s"].Value);

    int WorkoutSeconds => workoutStarted is { } started ? (int)Math.Max(0, (DateTimeOffset.UtcNow - started).TotalSeconds - pausedSoFar) : 0;

    string? NextName(PlanItem current) =>
        Today.Items.FirstOrDefault(item => item != current && !done.Contains(item.Exercise)) is { } next ? FitnessText.Exercise(L, Name(next.Exercise))
        : AddedCardio is not null ? L["Cardio"].Value : null;
}
