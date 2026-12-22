namespace FamilyHub.Client.Core;

/// <summary>One rough question of the strength check: how many of a movement the lifter can do now, as a few friendly ranges.</summary>
public sealed record StrengthQuestion(string Chain, string Title, IReadOnlyList<string> Options, IReadOnlyList<int> Levels);

/// <summary>
/// The strength check asks four rough questions and turns each answer into a starting level on that movement's progression
/// (see <see cref="Exercise.Rank"/>), so a beginner who cannot do a push-up yet starts on wall or incline push-ups.
/// A skipped question follows the other answers (pull-ups are not asked without a bar), and without any it starts light. Many squats
/// or push-ups show endurance, so they stop below the top level: pistol squats and archer push-ups are earned in workouts.
/// </summary>
public static class StrengthCheck
{
    public const int DefaultLevel = 2;

    public static readonly IReadOnlyList<StrengthQuestion> Questions =
    [
        new("push", "How many push-ups can you do?", ["Not yet", "1 to 5", "6 to 15", "16 to 25", "26 to 50", "More than 50"], [0, 2, 3, 4, 4, 5]),
        new("pull", "How many pull-ups can you do?", ["Not yet", "1 to 5", "6 to 12", "13 to 20", "More than 20"], [1, 2, 3, 4, 4]),
        new("squat", "How many bodyweight squats can you do?", ["Not without support", "1 to 10", "11 to 25", "26 to 50", "More than 50"], [0, 1, 2, 3, 3]),
        new("plank", "How long can you hold a plank?", ["Under 15 seconds", "15 to 45 seconds", "45 seconds to 2 minutes", "2 to 4 minutes", "Over 4 minutes"], [1, 1, 2, 2, 2])
    ];

    /// <summary>The starting level for a chain from the chosen answer index. A missing answer follows the others.</summary>
    public static int Level(string chain, IReadOnlyDictionary<string, int>? answers)
    {
        var question = Questions.FirstOrDefault(item => item.Chain == chain);
        if (chain == "bridge") return answers is not null && Level("squat", answers) >= 2 ? 1 : 0;
        if (question is null || answers is null || !answers.TryGetValue(chain, out var index) || index < 0 || index >= question.Levels.Count) return question is null ? DefaultLevel : Followed(question, answers);
        return question.Levels[index];
    }

    // The weaker of the other movements answered, never above the middle. A plank says little about a lift.
    static int Followed(StrengthQuestion question, IReadOnlyDictionary<string, int>? answers)
    {
        var others = Questions.Where(item => item != question && item.Chain != "plank" && answers?.TryGetValue(item.Chain, out var index) == true && index >= 0 && index < item.Levels.Count)
            .Select(item => item.Levels[answers![item.Chain]]).ToList();
        return Math.Clamp(others.Count == 0 ? DefaultLevel : Math.Min(3, others.Min()), question.Levels.Min(), question.Levels.Max());
    }
}
