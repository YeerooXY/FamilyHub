using System.Text.Json;

namespace FamilyHub.Client.Core;

public sealed record FitnessProfile(DateOnly Birth, string Sex, double HeightCm);

/// <summary>
/// The lift days, the exercises chosen per muscle group and the devices to connect, plus what the lifter has: the equipment they own
/// (an empty list means no equipment, bodyweight only), the weights each can load and their strength-check answers.
/// </summary>
public sealed record FitnessSetupChoices(IReadOnlyList<int> Days, IReadOnlyDictionary<string, IReadOnlyList<string>> Exercises, IReadOnlyList<string> Devices,
    IReadOnlyList<string>? Equipment = null, IReadOnlyDictionary<string, WeightLadder>? Ladders = null, IReadOnlyDictionary<string, int>? Strength = null, KitInventory? Kit = null,
    IReadOnlyList<string>? Favourites = null, string? PlaceId = null,
    IReadOnlyDictionary<string, PlaceGear>? Own = null, string? OwnId = null)
{
    /// <summary>The plan context; setups saved before equipment existed have none and keep the old behaviour.</summary>
    public PlanContext? Context => Equipment is null ? null : new(Equipment, Ladders, Strength, Kit, Favourites);
}

public sealed record FitnessGoal(string Type, DateOnly Start, DateOnly End, double StartKg, double? TargetKg);

public sealed record WeighIn(DateTimeOffset When, double Kg);

/// <summary>Everything the setup collects, as the app holds it. Each part is saved as one entry kind and replaced when it changes.</summary>
public sealed class FitnessState
{
    public const string ProfileKind = "profile", SetupKind = "setup", GoalKind = "goal", PlanKind = "plan";

    public FitnessProfile? Person { get; set; }
    public FitnessSetupChoices? Choices { get; set; }
    public FitnessSetupChoices? PersonalChoices { get; set; }
    public IReadOnlyList<FitnessPlace> Places { get; private set; } = [];
    public bool FamilyAvailable { get; private set; }
    public IReadOnlyList<FamilyWorkoutDay> FamilyDays { get; private set; } = [];
    /// <summary>Workouts other members made and shared.</summary>
    public IReadOnlyList<SavedWorkout> FamilyWorkouts { get; private set; } = [];
    public (DateOnly Date, string Label, PlanDay Day)? OtherDay { get => otherDay; set { otherDay = value; TodayChanged?.Invoke(); } }
    (DateOnly, string, PlanDay)? otherDay;
    /// <summary>Called when the workout chosen for today, or a change to it, should be kept.</summary>
    public Action? TodayChanged { get; set; }

    public void ApplyFamily(IReadOnlyList<FitnessEntry> shared, bool available)
    {
        Places = shared.Where(entry => entry.Kind == "place").Select(FitnessPlace.Read).OrderBy(place => place.Name).ToList();
        FamilyDays = FamilyWorkoutDay.Read(shared);
        FamilyWorkouts = SavedWorkout.Read(shared.Where(entry => entry.Author is not null));
        FamilyAvailable = available;
        var personal = PersonalChoices ?? Choices;
        if (personal?.PlaceId is { } id && Places.FirstOrDefault(place => place.Id == id) is { } selected)
            Choices = selected.Apply(personal);
    }
    public FitnessGoal? Target { get; set; }
    public PlanWeek? Week { get; set; }
    public DateOnly? LastWeighIn { get; set; }
    public double? LastKg { get; set; }
    public Dictionary<string, string> Ids { get; } = [];
    /// <summary>The plan day the lifter picked for a date, kept on the device for that day; other dates follow <see cref="DayFor"/>.</summary>
    public (DateOnly Date, int Day)? Picked { get => picked; set { picked = value; TodayChanged?.Invoke(); } }
    (DateOnly, int)? picked;

    /// <summary>The plan day trained on <paramref name="today"/>: the one picked, else the one WorkoutDays.Suggest gives.</summary>
    public int DayFor(PlanWeek week, IEnumerable<LiftLog> logs, int trainingDay, DateOnly today) =>
        Picked is { } choice && choice.Date == today && week.Days.Any(day => day.Day == choice.Day && day.Type != DayType.Rest)
            ? choice.Day : WorkoutDays.Suggest(week, logs, trainingDay, today);

    /// <summary>Every weigh-in, oldest first. The body weight the calculators use is a trend over these (<see cref="Athlete"/>).</summary>
    public IReadOnlyList<WeighIn> WeighIns => weighIns;
    readonly List<WeighIn> weighIns = [];
    Athlete? athlete;

    public bool Ready => Person is not null && Choices is not null && Target is not null;

    /// <summary>A weigh-in saved on this device, shown at once without loading the entries again.</summary>
    public void AddWeighIn(double kg, DateTimeOffset when)
    {
        weighIns.Add(new(when, kg));
        weighIns.Sort((a, b) => a.When.CompareTo(b.When));
        LastKg = weighIns[^1].Kg;
        LastWeighIn = DateOnly.FromDateTime(weighIns[^1].When.LocalDateTime);
        athlete = null;
    }

    /// <summary>
    /// The person as every calculator sees them on <paramref name="today"/>: one snapshot, so calories, starting weights, ranks and
    /// treadmill effort never disagree. Built once per day and rebuilt after a weigh-in.
    /// </summary>
    public Athlete AthleteOn(DateOnly today)
    {
        if (athlete is { } known && known.Today == today && ReferenceEquals(known.Person, Person) && ReferenceEquals(known.Goal, Target)) return known;
        return athlete = Athlete.From(this, today);
    }

    /// <summary>Keeps the newest entry of each kind. The entries arrive newest first.</summary>
    public static FitnessState From(IEnumerable<FitnessEntry> entries)
    {
        var state = new FitnessState();
        foreach (var entry in entries.OrderByDescending(entry => entry.At))
        {
            try
            {
                switch (entry.Kind)
                {
                    case "profile" when state.Person is null:
                        state.Person = new(DateOnly.Parse(entry.Data.GetProperty("birth").GetString()!), entry.Data.GetProperty("sex").GetString()!, entry.Data.GetProperty("height_cm").GetDouble());
                        state.Ids[ProfileKind] = entry.Id; break;
                    case "setup" when state.Choices is null:
                        state.PersonalChoices = state.Choices = new(entry.Data.GetProperty("days").EnumerateArray().Select(day => day.GetInt32()).ToList(),
                            entry.Data.GetProperty("exercises").EnumerateObject().ToDictionary(group => group.Name,
                                group => (IReadOnlyList<string>)group.Value.EnumerateArray().Select(name => name.GetString()!).ToList()),
                            entry.Data.GetProperty("devices").EnumerateArray().Select(name => name.GetString()!).ToList(),
                            entry.Data.TryGetProperty("equipment", out var owned) ? owned.EnumerateArray().Select(name => name.GetString()!).ToList() : null,
                            entry.Data.TryGetProperty("ladders", out var ladders) ? ReadLadders(ladders) : null,
                            entry.Data.TryGetProperty("strength", out var strength) ? strength.EnumerateObject().ToDictionary(item => item.Name, item => item.Value.GetInt32()) : null,
                            entry.Data.TryGetProperty("kit", out var kit) ? ReadKit(kit) : null,
                            entry.Data.TryGetProperty("favourites", out var favourites) ? favourites.EnumerateArray().Select(name => name.GetString()!).ToList() : null,
                            entry.Data.TryGetProperty("place", out var place) ? place.GetString() : null,
                            entry.Data.TryGetProperty("own", out var own) ? OwnPlaces.ReadAll(own) : null,
                            entry.Data.TryGetProperty("own_id", out var ownId) ? ownId.GetString() : null);
                        state.Ids[SetupKind] = entry.Id; break;
                    case "goal" when state.Target is null:
                        state.Target = new(entry.Data.GetProperty("type").GetString()!, DateOnly.Parse(entry.Data.GetProperty("start").GetString()!),
                            DateOnly.Parse(entry.Data.GetProperty("end").GetString()!), entry.Data.GetProperty("start_kg").GetDouble(),
                            entry.Data.TryGetProperty("target_kg", out var target) ? target.GetDouble() : null);
                        state.Ids[GoalKind] = entry.Id; break;
                    case "plan" when state.Week is null:
                        state.Week = ReadWeek(entry.Data); state.Ids[PlanKind] = entry.Id; break;
                    case "weighin":
                        var kg = entry.Data.GetProperty("kg").GetDouble();
                        if (double.IsFinite(kg) && kg > 0) state.weighIns.Add(new(entry.When, kg));
                        break;
                }
            }
            catch (Exception ex) when (ex is KeyNotFoundException or InvalidOperationException or FormatException) { }
        }
        state.weighIns.Reverse();
        if (state.weighIns.Count > 0)
        {
            state.LastKg = state.weighIns[^1].Kg;
            state.LastWeighIn = DateOnly.FromDateTime(state.weighIns[^1].When.LocalDateTime);
        }
        return state;
    }

    internal static Dictionary<string, WeightLadder> ReadLadders(JsonElement data) => data.EnumerateObject().ToDictionary(item => item.Name,
        item => new WeightLadder(item.Value.EnumerateArray().Select(step => new LadderStep(step[0].GetDouble(), step[1].GetDouble(), step[2].GetDouble())).ToList()));

    internal static KitInventory ReadKit(JsonElement data)
    {
        static Dictionary<double, int> Counts(JsonElement data, string name) => data.TryGetProperty(name, out var items)
            ? items.EnumerateObject().ToDictionary(item => double.Parse(item.Name, System.Globalization.CultureInfo.InvariantCulture), item => item.Value.GetInt32()) : [];
        var bars = data.TryGetProperty("bars", out var items)
            ? items.EnumerateObject().SelectMany(kind => kind.Value.EnumerateArray().Select(kg => new OwnedBar(kind.Name, kg.GetDouble()))).ToList() : null;
        return new(data.GetProperty("bar").GetDouble(), Counts(data, "plates"), Counts(data, "dumbbells"), bars);
    }

    public static PlanWeek ReadWeek(JsonElement data) => new(DateOnly.Parse(data.GetProperty("week").GetString()!),
        data.GetProperty("days").EnumerateArray().Select(day => new PlanDay(day.GetProperty("day").GetInt32(),
            Enum.Parse<DayType>(day.GetProperty("type").GetString()!, true),
            day.GetProperty("items").EnumerateArray().Select(item => new PlanItem(item.GetProperty("exercise").GetString()!, item.GetProperty("sets").GetInt32(),
                item.GetProperty("reps").GetInt32(), item.GetProperty("kg").GetDouble(), item.GetProperty("rest_s").GetInt32(),
                item.TryGetProperty("rest_before_strong", out var before) ? before.GetInt32() : null)).ToList(),
            day.TryGetProperty("strong", out var strong) && strong.GetBoolean(), day.TryGetProperty("light", out var light) && light.GetBoolean())).ToList());
}

public static class FitnessSetupEntries
{
    static string Day(DateOnly date) => date.ToString("yyyy-MM-dd", System.Globalization.CultureInfo.InvariantCulture);

    public static PendingFitness Profile(FitnessProfile profile, DateTimeOffset when, string? id = null) => new(id ?? PendingFitness.NewId(), "profile", when.ToUnixTimeSeconds(),
        JsonSerializer.Serialize(new Dictionary<string, object> { ["birth"] = Day(profile.Birth), ["sex"] = profile.Sex, ["height_cm"] = profile.HeightCm }));

    public static PendingFitness Setup(FitnessSetupChoices choices, DateTimeOffset when, string? id = null)
    {
        var data = new Dictionary<string, object> { ["days"] = choices.Days.OrderBy(day => day).ToList(),
            ["exercises"] = choices.Exercises.Where(group => group.Value.Count > 0).ToDictionary(group => group.Key, group => group.Value), ["devices"] = choices.Devices };
        if (choices.Equipment is not null) data["equipment"] = choices.Equipment;
        AddWeights(data, choices.Ladders, choices.Kit);
        if (choices.OwnId is not null) data["own_id"] = choices.OwnId;
        // The place trained at is the equipment above; the server allows 8 KB, so it is not written twice.
        if (choices.Own?.Where(item => item.Key != choices.OwnId).ToList() is { Count: > 0 } own) data["own"] = own.ToDictionary(item => item.Key, item =>
        {
            var gear = new Dictionary<string, object> { ["equipment"] = item.Value.Equipment, ["exercises"] = item.Value.Exercises.Where(group => group.Value.Count > 0).ToDictionary(group => group.Key, group => group.Value) };
            AddWeights(gear, item.Value.Ladders, item.Value.Kit);
            return gear;
        });
        if (choices.PlaceId is not null) data["place"] = choices.PlaceId;
        if (choices.Strength is { Count: > 0 } strength) data["strength"] = strength;
        if (choices.Favourites is { Count: > 0 } favourites) data["favourites"] = favourites.Distinct().Order().ToList();
        return new(id ?? PendingFitness.NewId(), "setup", when.ToUnixTimeSeconds(), JsonSerializer.Serialize(data));
    }

    static void AddWeights(Dictionary<string, object> data, IReadOnlyDictionary<string, WeightLadder>? weights, KitInventory? inventory)
    {
        if (weights is { Count: > 0 } ladders) data["ladders"] = ladders.ToDictionary(item => item.Key, item => item.Value.Steps.Select(step => new[] { step.From, step.Step, step.To }).ToList());
        if (inventory is { } kit)
        {
            static Dictionary<string, int> Counts(IReadOnlyDictionary<double, int> items) => items.Where(item => item.Value > 0)
                .ToDictionary(item => item.Key.ToString("0.##", System.Globalization.CultureInfo.InvariantCulture), item => item.Value);
            var saved = new Dictionary<string, object> { ["bar"] = kit.Bar, ["plates"] = Counts(kit.Plates), ["dumbbells"] = Counts(kit.Dumbbells) };
            if (kit.Bars is { Count: > 0 } bars) saved["bars"] = bars.GroupBy(bar => bar.Id).ToDictionary(kind => kind.Key, kind => kind.Select(bar => bar.Kg).Order().ToList());
            data["kit"] = saved;
        }
    }

    public static PendingFitness Goal(FitnessGoal goal, DateTimeOffset when, string? id = null)
    {
        var data = new Dictionary<string, object> { ["type"] = goal.Type, ["start"] = Day(goal.Start), ["end"] = Day(goal.End), ["start_kg"] = goal.StartKg };
        if (goal.TargetKg is { } target) data["target_kg"] = target;
        return new(id ?? PendingFitness.NewId(), "goal", when.ToUnixTimeSeconds(), JsonSerializer.Serialize(data));
    }

    public static PendingFitness Plan(PlanWeek week, DateTimeOffset when, string? id = null) => new(id ?? PendingFitness.NewId(), "plan", when.ToUnixTimeSeconds(),
        JsonSerializer.Serialize(new Dictionary<string, object>
        {
            ["week"] = Day(week.Monday),
            ["days"] = week.Days.Select(day =>
            {
                var data = new Dictionary<string, object> { ["day"] = day.Day, ["type"] = day.TypeName,
                    ["items"] = day.Items.Select(item =>
                    {
                        var saved = new Dictionary<string, object> { ["exercise"] = item.Exercise, ["sets"] = item.Sets, ["reps"] = item.Reps, ["kg"] = item.Kg, ["rest_s"] = item.RestSeconds };
                        if (day.Strong && item.RestBeforeStrong is { } before) saved["rest_before_strong"] = before;
                        return saved;
                    }).ToList() };
                if (day.Strong) data["strong"] = true;
                if (day.Light) data["light"] = true;
                return data;
            }).ToList()
        }));
}
