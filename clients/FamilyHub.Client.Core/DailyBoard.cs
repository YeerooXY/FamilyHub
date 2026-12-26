namespace FamilyHub.Client.Core;

/// <summary>A daily board someone is playing at midnight stays until it is finished (owner, 27 Dec 2026). It gives way after
/// one more day; a board nobody touched moves on at midnight.</summary>
public static class DailyBoard
{
    public static bool Stays(DateOnly day, bool started, DateOnly today) => started && day >= today.AddDays(-1);

    public static bool Stays(string seed, bool started, DateOnly today) => Shapes.TryParseDaily(seed, out var day) && Stays(day, started, today);
}
