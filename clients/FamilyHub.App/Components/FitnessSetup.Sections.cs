using FamilyHub.Client.Core;
using Microsoft.AspNetCore.Components;

namespace FamilyHub.App.Components;

/// <summary>
/// Changing one part of the setup later, from a Settings tile or Edit places: only that part's steps, filled
/// from what is saved. Saving stores the changed part; a change that affects the exercises (schedule, strength, equipment,
/// goal) also rebuilds this week's plan from it and the lifts logged so far, so it shows in the next workout.
/// </summary>
public partial class FitnessSetup
{
    /// <summary>The part to change: you, goal, schedule, place, strength or devices; null runs the whole setup.</summary>
    [Parameter] public string? Section { get; set; }
    [Parameter] public IReadOnlyList<FitnessEntry> Entries { get; set; } = [];

    bool Editing => Section is not null;
    string? savedGoal;

    IEnumerable<string> StrengthSteps => StrengthCheck.Questions.Where(item => item.Chain != "pull" || owned.Contains("pullup-bar")).Select(item => "strength-" + item.Chain);

    List<string> SectionSteps => Section switch
    {
        "you" => ["birth", "sex", "weight", "height", "done"],
        "schedule" => ["days", "done"],
        "strength" => [.. StrengthSteps, "done"],
        "devices" => ["devices", "done"],
        "goal" => ["goal", .. (goalType is not null ? new[] { "target" } : []), "time", "done"],
        _ => [.. (FamilyPlace ? new[] { "place-name" } : []), .. GearSteps, "done"]
    };

    void LoadSaved()
    {
        if (State.Person is { } person) { year = person.Birth.Year; month = person.Birth.Month; day = person.Birth.Day; sex = person.Sex; height = person.HeightCm; }
        if (State.Target is { } goal)
        {
            goalType = savedGoal = goal.Type;
            weight = State.LastKg ?? goal.StartKg;
            target = goal.TargetKg ?? weight;
            weeks = Math.Clamp((int)Math.Ceiling((goal.End.DayNumber - Today.DayNumber) / 7.0), 2, 52);
        }
        else if (State.LastKg is { } kg) weight = kg;
        if (State.Choices is not { } choices) return;
        picked = choices.Days.Order().ToList();
        perWeek = Math.Max(1, choices.Days.Count);
        foreach (var device in choices.Devices) devices.Add(device);
        foreach (var (chain, answer) in choices.Strength ?? new Dictionary<string, int>()) strength[chain] = answer;
        LoadEquipment(choices);
    }

    void LoadEquipment(FitnessSetupChoices choices)
    {
        owned.Clear(); machines.Clear(); ladders.Clear(); bars.Clear(); plates.Clear(); dumbbells.Clear(); barsChanged = false;
        foreach (var item in choices.Equipment ?? []) owned.Add(item);
        foreach (var (key, ladder) in choices.Ladders ?? new Dictionary<string, WeightLadder>()) ladders[key] = ladder;
        foreach (var id in choices.Exercises.Values.SelectMany(ids => ids))
            if (ExerciseCatalog.Find(id) is { } exercise && IsMachine(exercise)) machines.Add(id);
        if (choices.Kit is { } kit)
        {
            plates.Clear(); foreach (var (size, count) in kit.Plates) plates[size] = count;
            dumbbells.Clear(); foreach (var (kg, count) in kit.Dumbbells) dumbbells[kg] = count;
            bars.Clear(); bars.AddRange(kit.Bars ?? []);
            barsChanged = bars.Count > 0;
        }
        SyncBars();
        RebuildKit();
    }

    async Task SaveSection()
    {
        saving = true;
        var now = DateTimeOffset.UtcNow;
        var saved = Section switch
        {
            "you" => await Save(FitnessSetupEntries.Profile(new(birth!.Value, sex!, height), now))
                && (State.LastKg is { } last && Math.Abs(last - weight) < 0.05 || await Save(PendingFitness.WeighIn(weight, now))),
            "goal" => await SaveGoalAndPlan(now),
            "place" => await SavePlace(now),
            _ => await SaveChoicesAndPlan(now)
        };
        saving = false;
        if (!saved) { error ??= "Could not save your changes. Check your connection and try again."; await Focus("fit-setup-error"); return; }
        await Finished.InvokeAsync();
    }

    async Task<bool> SaveChoicesAndPlan(DateTimeOffset now)
    {
        var choices = ChoicesForProfile(Days);
        return await Save(FitnessSetupEntries.Setup(choices, now, State.Ids.GetValueOrDefault(FitnessState.SetupKind))) && (Section == "devices" || await SavePlan(EffectiveChoices(choices), State.Target?.Type ?? "strength", now));
    }

    async Task<bool> SaveGoalAndPlan(DateTimeOffset now)
    {
        var goal = new FitnessGoal(goalType!, Today, Today.AddDays(weeks * 7), weight, target);
        return await Save(FitnessSetupEntries.Goal(goal, now)) && (State.Choices is not { } choices || await SavePlan(choices, goal.Type, now));
    }

    Task<bool> SavePlan(FitnessSetupChoices choices, string goalType, DateTimeOffset now) => Save(PlanFor(State, Entries, choices, goalType, now));

    /// <summary>This week's plan made from these choices and the lifts logged so far.</summary>
    public static PendingFitness PlanFor(FitnessState State, IReadOnlyList<FitnessEntry> Entries, FitnessSetupChoices choices, string goalType, DateTimeOffset now)
    {
        var Today = DateOnly.FromDateTime(DateTime.Now);
        var week = PlanEngine.Build(PlanEngine.MondayOf(Today), choices.Days, choices.Exercises, goalType, LiftEstimates.Maxes(Entries, State), context: choices.Context.WithProgress(Entries, State.AthleteOn(Today).Age),
            maxChecks: State.AthleteOn(Today).MaxChecks);
        return FitnessSetupEntries.Plan(week, now, State.Ids.GetValueOrDefault(FitnessState.PlanKind));
    }
}
