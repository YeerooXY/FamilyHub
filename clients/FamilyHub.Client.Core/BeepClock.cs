using System.Diagnostics;

namespace FamilyHub.Client.Core;

/// <summary>The clock a beep test runs on. The app uses real time; visual checks register a faster one.</summary>
public interface IBeepClock
{
    double Now();
    Task WaitUntil(double seconds, CancellationToken cancel);
}

public sealed class RealBeepClock(double speed = 1) : IBeepClock
{
    readonly Stopwatch watch = Stopwatch.StartNew();
    public double Now() => watch.Elapsed.TotalSeconds * speed;

    public async Task WaitUntil(double seconds, CancellationToken cancel)
    {
        var wait = (seconds - Now()) / speed;
        if (wait > 0) await Task.Delay(TimeSpan.FromSeconds(wait), cancel);
    }
}
