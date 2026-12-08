namespace FamilyHub.Client.Core;

/// <summary>One muscle on the body map. Front is true for muscles drawn on the front view.</summary>
public sealed record Muscle(string Id, string Name, string Region, bool Front);

/// <summary>What one exercise trains: its strength standard (intermediate man, multiple of body weight; 0 is unscored), the part
/// of the body weight it moves, and percent shares per muscle.</summary>
public sealed record MuscleWork(string Exercise, double Standard, double BodyShare, IReadOnlyDictionary<string, int> Shares)
{
    /// <summary>Legs and hinges: women's standards are 75 percent of men's here and 60 percent for the upper body.</summary>
    public bool LowerBody => Shares.Where(pair => MuscleMap.LowerBody.Contains(pair.Key)).Sum(pair => pair.Value) >= 50;
}

/// <summary>A muscle's state: strength score (50 is an intermediate lifter, 100 elite; null without enough data), how much of it
/// the score rests on, when it was last trained and its hard sets in the last seven days.</summary>
public sealed record MuscleState(Muscle Muscle, double? Score, double Coverage, DateTimeOffset? LastTrained, double WeekSets);

/// <summary>Something to fix: a muscle behind the rest, behind its partner, not trained lately, or without data.</summary>
public sealed record MuscleGap(string Muscle, string Kind, string? Partner = null);

/// <summary>
/// Strength and training freshness per muscle from the logged lifts. Each lift's estimated max (LiftProgression, with body weight
/// added for bodyweight work) is scored against its standard; a muscle's score is the average of its lifts' scores weighted by
/// how much each lift works it. Muscles are compared with the lifter's overall level and with their partners (rear and front
/// delts, hamstrings and quads, upper back and chest, glute med and glute max).
/// </summary>
public static class MuscleMap
{
    public static readonly IReadOnlyList<Muscle> All =
    [
        new("chest-upper", "Upper chest", "chest", true), new("chest-mid", "Middle chest", "chest", true), new("chest-lower", "Lower chest", "chest", true),
        new("delt-front", "Front delts", "shoulders", true), new("delt-side", "Side delts", "shoulders", true), new("delt-rear", "Rear delts", "shoulders", false),
        new("rotator-cuff", "Rotator cuff", "shoulders", false),
        new("traps-upper", "Upper traps", "back", false), new("traps-mid", "Middle traps", "back", false), new("lats", "Lats", "back", false),
        new("rhomboids", "Rhomboids", "back", false), new("lower-back", "Lower back", "back", false),
        new("biceps", "Biceps", "arms", true), new("brachialis", "Brachialis", "arms", true), new("triceps", "Triceps", "arms", false),
        new("forearm-flexors", "Forearm flexors", "arms", true), new("forearm-extensors", "Forearm extensors", "arms", false),
        new("abs", "Abs", "core", true), new("obliques", "Obliques", "core", true),
        new("glute-max", "Glutes", "legs", false), new("glute-med", "Side glutes", "legs", false), new("quads", "Quads", "legs", true),
        new("hamstrings", "Hamstrings", "legs", false), new("adductors", "Inner thighs", "legs", true), new("calves", "Calves", "legs", false)
    ];

    internal static readonly HashSet<string> LowerBody = ["glute-max", "glute-med", "quads", "hamstrings", "adductors", "calves", "lower-back"];

    /// <summary>Partners compared directly: the first should reach the second's score minus the allowed gap.</summary>
    public static readonly IReadOnlyList<(string Muscle, string Partner)> Pairs =
        [("delt-rear", "delt-front"), ("hamstrings", "quads"), ("traps-mid", "chest-mid"), ("lats", "chest-mid"), ("glute-med", "glute-max"), ("chest-upper", "chest-mid")];

    public const double GapPoints = 12, MinCoverage = 0.3, SetShare = 15;
    public const int StaleDays = 10;

    public static readonly IReadOnlyDictionary<string, MuscleWork> Work = MuscleData.Table
        .Split('\n', StringSplitOptions.RemoveEmptyEntries | StringSplitOptions.TrimEntries)
        .Select(line => line.Split('|'))
        .Select(part => new MuscleWork(part[0], double.Parse(part[1], System.Globalization.CultureInfo.InvariantCulture),
            double.Parse(part[2], System.Globalization.CultureInfo.InvariantCulture),
            part[3].Split(',', StringSplitOptions.TrimEntries).Select(share => share.Split(' '))
                .ToDictionary(pair => pair[0], pair => int.Parse(pair[1], System.Globalization.CultureInfo.InvariantCulture))))
        .ToDictionary(work => work.Exercise);

    public static Muscle? Find(string id) => All.FirstOrDefault(muscle => muscle.Id == id);

    /// <summary>The strength score of one exercise from its logs: 50 at the standard, 100 at twice it. Null when unscored.</summary>
    public static double? ExerciseScore(string exerciseId, IEnumerable<LiftLog> logs, double bodyKg, string? sex, DateTimeOffset now)
    {
        if (!Work.TryGetValue(exerciseId, out var work) || work.Standard <= 0 || bodyKg <= 0) return null;
        var loaded = logs.Select(log => log with { Sets = log.Sets.Select(set => set with { Kg = set.Kg + work.BodyShare * bodyKg }).ToList() });
        if (LiftProgression.Estimate(loaded, now) is not { } max || max <= 0) return null;
        var standard = work.Standard * bodyKg * (sex == "female" ? work.LowerBody ? 0.75 : 0.6 : 1);
        return Math.Clamp(50 * max / standard, 0, 100);
    }

    /// <summary>Every muscle's state from the logs. Logs are matched to exercises by name.</summary>
    public static IReadOnlyList<MuscleState> States(IReadOnlyList<LiftLog> logs, double bodyKg, string? sex, DateTimeOffset now)
    {
        var byExercise = ExerciseCatalog.All
            .Select(exercise => (exercise.Id, Logs: logs.Where(log => WorkoutRecents.Matches(log, exercise.Name) && log.Working.Any(set => set.Reps > 0)).ToList()))
            .Where(pair => pair.Logs.Count > 0 && Work.ContainsKey(pair.Id)).ToList();
        var scores = byExercise.ToDictionary(pair => pair.Id, pair => ExerciseScore(pair.Id, pair.Logs, bodyKg, sex, now));
        return All.Select(muscle =>
        {
            double weighted = 0, shares = 0, weekSets = 0;
            DateTimeOffset? last = null;
            foreach (var (id, mine) in byExercise)
            {
                var share = Work[id].Shares.GetValueOrDefault(muscle.Id);
                if (share == 0) continue;
                if (scores[id] is { } score) { weighted += score * share; shares += share; }
                if (share >= SetShare && mine.Max(log => log.When) is var newest && (last is null || newest > last)) last = newest;
                weekSets += mine.Where(log => (now - log.When).TotalDays < 7).Sum(log => log.Working.Count(set => set.Reps > 0)) * share / 100.0;
            }
            var coverage = Math.Min(1, shares / 100);
            return new MuscleState(muscle, coverage >= MinCoverage ? weighted / shares : null, coverage, last, Math.Round(weekSets, 1));
        }).ToList();
    }

    /// <summary>The lifter's overall level: the median score of the muscles that have one.</summary>
    public static double? Overall(IEnumerable<MuscleState> states)
    {
        var scores = states.Where(state => state.Score is not null).Select(state => state.Score!.Value).Order().ToList();
        return scores.Count == 0 ? null : scores.Count % 2 == 1 ? scores[scores.Count / 2] : (scores[scores.Count / 2 - 1] + scores[scores.Count / 2]) / 2;
    }

    /// <summary>What to work on, most important first: muscles without data, muscles behind their partner, muscles behind the
    /// overall level, then muscles not trained for ten days.</summary>
    public static IReadOnlyList<MuscleGap> Gaps(IReadOnlyList<MuscleState> states, DateTimeOffset now)
    {
        var byId = states.ToDictionary(state => state.Muscle.Id);
        var overall = Overall(states);
        var gaps = new List<MuscleGap>();
        gaps.AddRange(states.Where(state => state.Score is null).Select(state => new MuscleGap(state.Muscle.Id, "untested")));
        foreach (var (muscle, partner) in Pairs)
            if (byId[muscle].Score is { } mine && byId[partner].Score is { } theirs && mine < theirs - GapPoints) gaps.Add(new(muscle, "partner", partner));
        if (overall is { } level)
            gaps.AddRange(states.Where(state => state.Score < level - GapPoints && gaps.All(gap => gap.Muscle != state.Muscle.Id))
                .OrderBy(state => state.Score).Select(state => new MuscleGap(state.Muscle.Id, "behind")));
        gaps.AddRange(states.Where(state => state.LastTrained is { } at && (now - at).TotalDays >= StaleDays)
            .OrderBy(state => state.LastTrained).Select(state => new MuscleGap(state.Muscle.Id, "stale")));
        return gaps;
    }

    /// <summary>Exercises that work a muscle most, of those the equipment and <paramref name="fits"/> allow: scored lifts first, so one set also measures it.</summary>
    public static IReadOnlyList<Exercise> Suggestions(string muscle, IReadOnlyCollection<string>? owned, int limit = 3, Func<Exercise, bool>? fits = null) =>
        ExerciseCatalog.All.Where(exercise => exercise.Possible(owned) && Work.TryGetValue(exercise.Id, out var work) && work.Shares.GetValueOrDefault(muscle) >= 20 && fits?.Invoke(exercise) != false)
            .OrderByDescending(exercise => Work[exercise.Id].Standard > 0)
            .ThenByDescending(exercise => Work[exercise.Id].Shares[muscle])
            .Take(limit).ToList();

    /// <summary>The exercise that measures an untested muscle best: the scored lift with the largest share of it.</summary>
    public static Exercise? TestFor(string muscle, IReadOnlyCollection<string>? owned, Func<Exercise, bool>? fits = null) =>
        Suggestions(muscle, owned, int.MaxValue, fits).FirstOrDefault(exercise => Work[exercise.Id].Standard > 0);
}
