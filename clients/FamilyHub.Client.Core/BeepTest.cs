namespace FamilyHub.Client.Core;

/// <summary>
/// The 20 m shuttle (beep) test on a treadmill: only the belt speed matters. Level 1 starts at StartKmh and every
/// level adds StepKmh. A level lasts about LevelSeconds and ends on a shuttle boundary.
/// Defaults match the NETFIT recording: 8.0 km/h (a 9 second shuttle) rising 0.5 per level, 17.5 km/h at level 20.
/// CeilingLevel is the last level. First attempts use Gentle (0.1 km/h per level, 22 levels, 10.1 km/h at the end);
/// Full (0.5 km/h per level, 17.5 km/h at level 20) is offered after the fitness check.
/// </summary>
public sealed record BeepTestPlan(double StartKmh = 8.0, double StepKmh = 0.5, int LevelSeconds = 60,
    double LaneMeters = 20, int CeilingLevel = 20)
{
    /// <summary>First attempts: 8.0 km/h rising 0.1 per level for 22 minutes, ending at 10.1 km/h.</summary>
    public static BeepTestPlan Gentle { get; } = new(StepKmh: 0.1, CeilingLevel: 22);

    /// <summary>The NETFIT recording: 8.0 km/h rising 0.5 per level, 17.5 km/h at level 20.</summary>
    public static BeepTestPlan Full { get; } = new();

    public double SpeedKmh(int level) => Math.Round(StartKmh + StepKmh * (Math.Max(1, level) - 1), 2);

    public double ShuttleSeconds(int level) => LaneMeters / (SpeedKmh(level) / 3.6);

    public int ShuttlesInLevel(int level) => (int)Math.Ceiling(LevelSeconds / ShuttleSeconds(level));

    /// <summary>Where the runner is after a number of seconds. Null once the ceiling level is finished.</summary>
    public BeepPosition? At(double elapsedSeconds)
    {
        var clock = 0.0; var total = 0;
        for (var level = 1; level <= CeilingLevel; level++)
        {
            var shuttle = ShuttleSeconds(level); var count = ShuttlesInLevel(level);
            var end = clock + shuttle * count;
            if (elapsedSeconds < end)
            {
                var into = (int)Math.Floor((elapsedSeconds - clock) / shuttle);
                var nextBeep = clock + shuttle * (into + 1) - elapsedSeconds;
                return new BeepPosition(level, into + 1, count, total + into + 1, SpeedKmh(level), nextBeep);
            }
            clock = end; total += count;
        }
        return null;
    }

    /// <summary>Result for a runner who stopped: finished levels and shuttles, and the distance run.</summary>
    public BeepAttempt Result(double elapsedSeconds, BeepStop stoppedBy, DateTimeOffset when, string profile)
    {
        var position = At(elapsedSeconds);
        var capped = position is null;
        var level = capped ? CeilingLevel : position!.Level;
        var shuttleInLevel = capped ? ShuttlesInLevel(CeilingLevel) : position!.ShuttleInLevel - 1;
        var total = capped ? Enumerable.Range(1, CeilingLevel).Sum(ShuttlesInLevel)
            : Math.Max(0, position!.TotalShuttles - 1);
        return new BeepAttempt(when, profile, level, shuttleInLevel, total, total * LaneMeters,
            capped ? BeepStop.Ceiling : stoppedBy, SpeedKmh(level), StartKmh, StepKmh, CeilingLevel);
    }
}

/// <param name="Level">Current level, starting at 1.</param>
/// <param name="ShuttleInLevel">The shuttle being run, starting at 1.</param>
/// <param name="NextBeepInSeconds">Time until the next beep.</param>
public sealed record BeepPosition(int Level, int ShuttleInLevel, int ShuttlesInLevel, int TotalShuttles,
    double SpeedKmh, double NextBeepInSeconds);

public enum BeepStop { Runner, Ceiling, Disconnected, Safety }

/// <summary>A saved attempt. Level and ShuttleInLevel count completed shuttles, so 7.5 reads as level 7, shuttle 5.</summary>
public sealed record BeepAttempt(DateTimeOffset When, string Profile, int Level, int ShuttleInLevel, int TotalShuttles,
    double Meters, BeepStop StoppedBy, double LastSpeedKmh, double StartKmh, double StepKmh, int CeilingLevel)
{
    public string Label => $"{Level}.{ShuttleInLevel}";
}
