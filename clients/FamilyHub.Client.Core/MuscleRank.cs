namespace FamilyHub.Client.Core;

/// <summary>A rank: one of nine tiers with three divisions each (III lowest, I highest), and the score it came from.</summary>
public sealed record Rank(int Tier, int Division, double Score)
{
    public string Name => MuscleRank.Tiers[Tier];
    /// <summary>"Steel II": the tier and its division as roman numerals.</summary>
    public string Label => Tier == MuscleRank.Tiers.Count - 1 ? Name : $"{Name} {new[] { "III", "II", "I" }[Division - 1]}";
}

/// <summary>
/// Ranks for each muscle and overall, from the muscle scores (50 is an intermediate lifter at the strength standard, 100 is
/// twice it). Tiers follow the share of the standard: Stone under 40 percent, Copper to 60, Bronze to 80, Iron to 100,
/// Steel to 120, Silver to 145, Gold to 170, Titan to 200, Diamond at 200 (the top score, no divisions). Each tier but
/// Diamond splits into three equal divisions. The overall rank is the average of the muscle scores weighted by muscle size, and needs scores for at least
/// 60 percent of the body; until then it shows how much is left to test.
/// </summary>
public static class MuscleRank
{
    public static readonly IReadOnlyList<string> Tiers = ["Stone", "Copper", "Bronze", "Iron", "Steel", "Silver", "Gold", "Titan", "Diamond"];
    /// <summary>Lower edges of each tier as a share of the standard.</summary>
    static readonly double[] Edges = [0, 0.4, 0.6, 0.8, 1.0, 1.2, 1.45, 1.7, 2.0];
    public const double OverallCoverage = 0.6;

    /// <summary>Relative muscle size, so the overall rank is not driven by small muscles alone (forearms count less than quads).</summary>
    public static readonly IReadOnlyDictionary<string, double> Size = new Dictionary<string, double>
    {
        ["chest-upper"] = 1, ["chest-mid"] = 1.5, ["chest-lower"] = 1, ["delt-front"] = 0.8, ["delt-side"] = 0.8, ["delt-rear"] = 0.8, ["rotator-cuff"] = 0.5,
        ["traps-upper"] = 1, ["traps-mid"] = 1, ["lats"] = 2, ["rhomboids"] = 0.6, ["lower-back"] = 1.2,
        ["biceps"] = 0.8, ["brachialis"] = 0.5, ["triceps"] = 1.2, ["forearm-flexors"] = 0.5, ["forearm-extensors"] = 0.4,
        ["abs"] = 1, ["obliques"] = 0.8, ["glute-max"] = 2, ["glute-med"] = 0.8, ["quads"] = 2.5, ["hamstrings"] = 1.8, ["adductors"] = 1.2, ["calves"] = 1
    };

    public static Rank Of(double score)
    {
        var share = Math.Max(0, score) / 50;
        var tier = Array.FindLastIndex(Edges, edge => share >= edge);
        if (tier == Edges.Length - 1) return new(tier, 3, score);
        var within = (share - Edges[tier]) / (Edges[tier + 1] - Edges[tier]);
        return new(tier, Math.Clamp((int)Math.Floor(within * 3) + 1, 1, 3), score);
    }

    /// <summary>The overall rank, or null with the share of the body scored so far when under 60 percent.</summary>
    public static (Rank? Rank, double Scored) Overall(IEnumerable<MuscleState> states)
    {
        var all = states.ToList();
        var total = all.Sum(state => Size[state.Muscle.Id]);
        var scored = all.Where(state => state.Score is not null).ToList();
        var share = scored.Sum(state => Size[state.Muscle.Id]) / total;
        if (share < OverallCoverage) return (null, share);
        var score = scored.Sum(state => state.Score!.Value * Size[state.Muscle.Id]) / scored.Sum(state => Size[state.Muscle.Id]);
        return (Of(score), share);
    }

    /// <summary>A region's rank (chest, shoulders, back, arms, core, legs) from its scored muscles, weighted by size.</summary>
    public static Rank? Region(IEnumerable<MuscleState> states, string region)
    {
        var mine = states.Where(state => state.Muscle.Region == region && state.Score is not null).ToList();
        return mine.Count == 0 ? null : Of(mine.Sum(state => state.Score!.Value * Size[state.Muscle.Id]) / mine.Sum(state => Size[state.Muscle.Id]));
    }
}
