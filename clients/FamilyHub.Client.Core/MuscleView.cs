namespace FamilyHub.Client.Core;

/// <summary>How the body drawing reads the muscle data: freshness by days since training, and the muscles an exercise works.</summary>
public static class MuscleView
{
    /// <summary>A muscle is fresh for three days, trained a few days ago until day nine, and stale from day ten.</summary>
    public const int FreshDays = 4;
    /// <summary>A muscle is a main target with at least this part of the exercise's largest share, and a helper from this percent.</summary>
    public const double PrimaryPart = 0.6;
    public const int HelperShare = 5;

    /// <summary>Whole calendar days since the muscle was trained, counted where the lifter is; null when it never was.</summary>
    public static int? Days(DateTimeOffset? last, DateTimeOffset now) =>
        last is { } at ? Math.Max(0, (now.Date - at.ToOffset(now.Offset).Date).Days) : null;

    /// <summary>fresh, recent (a few days), stale (ten days or more) or never.</summary>
    public static string Freshness(DateTimeOffset? last, DateTimeOffset now) => Days(last, now) switch
    {
        null => "never",
        < FreshDays => "fresh",
        < MuscleMap.StaleDays => "recent",
        _ => "stale"
    };

    /// <summary>The muscles an exercise targets, largest share first.</summary>
    public static IReadOnlyList<string> Primary(string exercise) => Shares(exercise) is { Count: > 0 } shares
        ? shares.Where(share => share.Value >= shares[0].Value * PrimaryPart).Select(share => share.Key).ToList() : [];

    /// <summary>The muscles that help in an exercise, largest share first; traces are left out.</summary>
    public static IReadOnlyList<string> Secondary(string exercise) => Shares(exercise) is { Count: > 0 } shares
        ? shares.Where(share => share.Value < shares[0].Value * PrimaryPart && share.Value >= HelperShare).Select(share => share.Key).ToList() : [];

    /// <summary>The muscles these exercises train enough to count as trained, by the same share as MuscleState.LastTrained.</summary>
    public static HashSet<string> Trained(IEnumerable<string> exercises) =>
        exercises.SelectMany(Shares).Where(share => share.Value >= MuscleMap.SetShare).Select(share => share.Key).ToHashSet();

    static List<KeyValuePair<string, int>> Shares(string exercise) =>
        MuscleMap.Work.TryGetValue(exercise, out var work) ? work.Shares.OrderByDescending(share => share.Value).ToList() : [];
}
