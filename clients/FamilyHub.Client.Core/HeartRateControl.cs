namespace FamilyHub.Client.Core;

/// <summary>A heart rate band to hold during a treadmill run, in beats per minute.</summary>
public sealed record HeartRateTarget(string Zone, int Low, int High);

/// <summary>
/// Holds the runner in a heart rate band by changing the belt speed; the incline stays as planned. Each section starts at
/// its planned speed. After the heart has had time to respond the speed moves by a small step at most every 20 seconds,
/// staying between half and 1.3 times the plan. A heart rate close to the maximum slows the belt by 1 km/h at once.
/// Without a fresh, believable reading the belt never speeds up: a belt above the plan comes back down to it, and a belt
/// the controller slowed stays slowed, because a strap that slips or drops out must not undo a slow-down.
/// </summary>
public static class HeartRateControl
{
    public const double StepKmh = 0.3, DropKmh = 1.0, MinShare = 0.5, MaxShare = 1.3;
    /// <summary>Seconds after a section starts before the first change, and between changes.</summary>
    public const double SettleSeconds = 45, IntervalSeconds = 20, DropIntervalSeconds = 10;

    public static readonly string[] Zones = ["easy", "moderate", "hard"];

    /// <summary>Readings outside this range come from a slipping strap or a bad contact, not from a heart, and are ignored.</summary>
    public const int MinBelievableBpm = 40, MaxBelievableBpm = 220;

    /// <summary>The band for a zone as a share of the heart rate reserve (Karvonen): easy 50 to 60 percent, moderate 60 to 70,
    /// hard 70 to 85. Null for an unknown zone.</summary>
    public static HeartRateTarget? Target(string? zone, int age)
    {
        (double Low, double High)? share = zone switch
        {
            "easy" => (0.50, 0.60), "moderate" => (0.60, 0.70), "hard" => (0.70, 0.85), _ => null
        };
        if (share is not { } band) return null;
        var max = CardioEffort.MaxBpm(age);
        int At(double part) => (int)Math.Round(CardioEffort.RestingBpm + part * (max - CardioEffort.RestingBpm), MidpointRounding.AwayFromZero);
        return new(zone!, At(band.Low), At(band.High));
    }

    /// <summary>The heart rate that counts as close to the maximum: 95 percent of it.</summary>
    public static int Ceiling(int age) => (int)Math.Floor(CardioEffort.MaxBpm(age) * 0.95);

    /// <summary>
    /// The speed to set now, or null to keep the current one. <paramref name="bpm"/> is null when no fresh reading exists;
    /// <paramref name="sinceChange"/> counts seconds since this controller last changed the speed in the section.
    /// </summary>
    public static double? Next(HeartRateTarget target, int age, double planned, double current, int? bpm,
        double inSection, double sinceChange)
    {
        var low = Math.Round(planned * MinShare, 1);
        var high = Math.Round(planned * MaxShare, 1);
        double? Changed(double speed)
        {
            var next = Math.Round(Math.Clamp(speed, low, high), 1);
            return Math.Abs(next - current) < 0.05 ? null : next;
        }

        if (bpm is not { } rate || rate is < MinBelievableBpm or > MaxBelievableBpm)
            return current > planned + 0.05 ? Changed(planned) : null;
        if (rate >= Ceiling(age)) return sinceChange >= DropIntervalSeconds ? Changed(current - DropKmh) : null;
        if (inSection < SettleSeconds || sinceChange < IntervalSeconds) return null;
        if (rate < target.Low) return Changed(current + StepKmh);
        if (rate > target.High) return Changed(current - StepKmh);
        return null;
    }
}
