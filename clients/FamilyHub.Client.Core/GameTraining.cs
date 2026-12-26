using System.Security.Cryptography;
using System.Text;
using System.Text.Json;

namespace FamilyHub.Client.Core;

/// <summary>One way to solve a puzzle: its name, the question on its boards, the rule it teaches, and the boards to practise it on.</summary>
public sealed record TrainingStrategy(string Id, int Level, string Name, string Ask, string Rule, IReadOnlyList<string> Boards);

/// <summary>The training of every game that has one: strategies from newbie to expert (owner, 26 Dec 2026).</summary>
public static class GameTraining
{
    public const string Kind = "training";
    public static readonly IReadOnlyList<string> Levels = ["Newbie", "Beginner", "Skilled", "Advanced", "Expert"];

    public static IReadOnlyList<TrainingStrategy> For(string game) => game switch
    {
        "sudoku" => SudokuTraining.Strategies,
        "topple" => ToppleTraining.Strategies,
        "shapes" => ShapesTraining.Strategies,
        _ => []
    };

    /// <summary>The first strategy not learned yet, or null when all are.</summary>
    public static TrainingStrategy? Next(string game, IReadOnlySet<string> learned) => For(game).FirstOrDefault(strategy => !learned.Contains(strategy.Id));

    /// <summary>A learned strategy as saved on the server, the same entry from every device.</summary>
    public static PendingFitness Learned(string game, string strategy, DateTimeOffset when) => new(
        new Guid(SHA256.HashData(Encoding.UTF8.GetBytes($"training:{game}:{strategy}")).AsSpan(0, 16)).ToString("N"), Kind, when.ToUnixTimeSeconds(),
        JsonSerializer.Serialize(new Dictionary<string, object> { ["game"] = game, ["strategy"] = strategy }));
}
