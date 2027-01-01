using FamilyHub.Client.Core;

namespace MusicPopupHost;

/// <summary>A pretend Health Connect. A page sees it only when a test turned it on before loading, so the other tests run on a phone without one.</summary>
public sealed class HealthStoreFixture : IHealthStore
{
    /// <param name="On">Whether this phone has a store.</param>
    /// <param name="Answer">What the phone's dialog brings: allow, refuse or broken; or silent, when the phone no longer asks.</param>
    /// <param name="Watch">What the watch left there: nothing, minutes (a reading every two minutes) or seconds.</param>
    /// <param name="Wait">How long each answer takes, in milliseconds.</param>
    /// <param name="Broken">Whether reading fails.</param>
    public sealed record State(bool On = false, bool Allowed = false, string Answer = "allow", string Watch = "nothing", int Wait = 0, bool Broken = false);

    static volatile State now = new();
    static int asked, read, opened;

    public static IHealthStore? Find() => now.On ? new HealthStoreFixture() : null;
    public static object Set(State state) { now = state; (asked, read, opened) = (0, 0, 0); return Counts(); }
    public static object Counts() => new { asked, read, opened, allowed = now.Allowed };

    public bool Allowed => now.Allowed;

    public void OpenSettings() => Interlocked.Increment(ref opened);

    public async Task<HealthAnswer> AskAsync()
    {
        Interlocked.Increment(ref asked);
        await Task.Delay(now.Wait);
        if (now.Answer == "broken") throw new InvalidOperationException("The dialog did not open.");
        if (now.Answer == "allow") now = now with { Allowed = true };
        return now.Allowed ? HealthAnswer.Allowed : now.Answer == "silent" ? HealthAnswer.NotAsked : HealthAnswer.Refused;
    }

    public async Task<IReadOnlyList<HealthReading>> HeartAsync(DateTimeOffset from, DateTimeOffset to, CancellationToken cancel = default)
    {
        Interlocked.Increment(ref read);
        await Task.Delay(now.Wait, cancel);
        if (now.Broken) throw new InvalidOperationException("Health Connect could not be read.");
        var step = now.Watch switch { "seconds" => 1, "minutes" => 120, _ => 0 };
        var readings = new List<HealthReading>();
        // From one full step on, as a watch measures by its own clock. The heart climbs over eight minutes and calms down in between.
        for (var at = step == 0 ? long.MaxValue : (from.ToUnixTimeSeconds() / step + 1) * step; at <= to.ToUnixTimeSeconds(); at += step)
            readings.Add(new(DateTimeOffset.FromUnixTimeSeconds(at), (int)Math.Round(128 + 26 * Math.Sin(at / 77.0) + 6 * Math.Sin(at / 11.0)), "com.garmin.android.apps.connectmobile"));
        return readings;
    }
}
