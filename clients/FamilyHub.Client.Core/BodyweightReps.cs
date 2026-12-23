namespace FamilyHub.Client.Core;

/// <summary>
/// Reps for bodyweight sets. A variant that is new to the lifter starts at 8 (6 on a strength day, 12 for small movements); after that the plan follows what
/// the last session showed, two short of the lifter's limit, up to 15, where the next variant is earned (<see cref="StrengthProgress"/>).
/// </summary>
public static class BodyweightReps
{
    public const int Fewest = 3, First = 8, Strength = 6;

    public static int Start(DayType type, Exercise exercise) => !exercise.Compound ? 12 : type == DayType.Strength ? Strength : First;

    /// <summary>The reps for the next session, or null without one to go by. After a break the start applies again at most.</summary>
    public static int? Next(IEnumerable<LiftLog> logs, DateTimeOffset now, DayType type, Exercise exercise)
    {
        var all = logs.Where(log => !log.InSeconds && log.Working.Count > 0).OrderByDescending(log => log.When).ToList();
        if ((all.FirstOrDefault(log => !log.Light) ?? all.FirstOrDefault()) is not { } last) return null;
        // The first set shows the limit; the later ones are tired and say less.
        // Sets with added weight say little about the reps without it, so they count only when there are no others, and never lower the start.
        var plain = last.Working.Where(set => set.Kg <= 0).ToList();
        var limit = (plain.Count > 0 ? plain : last.Working).Max(set => set.Reps + LiftProgression.Reserve(set.Rir));
        if (plain.Count == 0) limit = Math.Max(limit, Start(type, exercise) + 2);
        var most = (now - last.When).TotalDays > LiftProgression.BreakDays ? Start(type, exercise) : type == DayType.Strength && exercise.Compound ? 10 : StrengthProgress.RepsToMoveUp;
        return Math.Clamp((int)Math.Floor(limit - 2 + 1e-9), Fewest, most);
    }
}
