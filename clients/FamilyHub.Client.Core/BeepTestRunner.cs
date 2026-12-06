namespace FamilyHub.Client.Core;

public enum BeepPhase { Idle, Countdown, Running, Cooldown, Finished }

/// <summary>
/// Runs a beep test on the treadmill: a short countdown walk, then each level's speed at the right second, then a
/// cooldown walk. The runner can stop at any time. A safety key pull, a console stop and a lost link all end the
/// attempt where it stands. The clock and the waiting are injected so the whole test can be checked without waiting.
/// </summary>
public sealed class BeepTestRunner(TreadmillSession session, BeepTestPlan plan, string profile, int rung,
    Func<double> clock, Func<double, CancellationToken, Task> waitUntil, Func<DateTimeOffset>? now = null)
{
    public const double CountdownSeconds = 10, CooldownSeconds = 120, WalkKmh = 4.0;

    CancellationTokenSource? cancel;
    BeepStop? requested;
    double startedAt, phaseAt;

    public BeepPhase Phase { get; private set; }
    public BeepAttempt? Result { get; private set; }
    public string? StopProblem { get; private set; }
    public event Action? Changed;

    public BeepTestPlan Plan => plan;
    public int Rung => rung;
    public double PhaseSeconds => Math.Max(0, clock() - phaseAt);
    public double ElapsedSeconds => Phase == BeepPhase.Running ? Math.Max(0, clock() - startedAt) : 0;
    public double TotalSeconds => Enumerable.Range(1, plan.CeilingLevel).Sum(l => plan.ShuttleSeconds(l) * plan.ShuttlesInLevel(l));

    /// <summary>Seconds from the start of level 1 until a level begins.</summary>
    public double LevelStart(int level) => Enumerable.Range(1, level - 1).Sum(l => plan.ShuttleSeconds(l) * plan.ShuttlesInLevel(l));

    /// <summary>Every beep, in seconds from the start of level 1: one per shuttle, flagged where a new level begins.</summary>
    public IReadOnlyList<(double At, bool LevelStart)> Beeps()
    {
        var beeps = new List<(double, bool)>();
        for (var level = 1; level <= plan.CeilingLevel; level++)
            for (var shuttle = 0; shuttle < plan.ShuttlesInLevel(level); shuttle++)
                beeps.Add((LevelStart(level) + shuttle * plan.ShuttleSeconds(level), shuttle == 0));
        return beeps;
    }

    /// <summary>The runner pressed Stop. Works at any moment, including during the countdown.</summary>
    public void RequestStop() => Request(BeepStop.Runner);

    void Request(BeepStop why)
    {
        requested ??= why;
        try { cancel?.Cancel(); } catch (ObjectDisposedException) { }
    }

    void Set(BeepPhase phase) { Phase = phase; phaseAt = clock(); Changed?.Invoke(); }

    static BeepStop Map(TreadmillStop stop) => stop switch
    {
        TreadmillStop.SafetyKey => BeepStop.Safety,
        TreadmillStop.LinkLost => BeepStop.Disconnected,
        _ => BeepStop.Runner
    };

    void OnExternal(TreadmillStop stop) => Request(Map(stop));

    /// <summary>Runs the whole test. Returns the attempt, or null when it was stopped before level 1 began.</summary>
    public async Task<BeepAttempt?> RunAsync()
    {
        cancel = new(); requested = null; Result = null; StopProblem = null;
        session.StoppedExternally += OnExternal;
        var elapsed = 0.0;
        try
        {
            session.SpeedLimitKmh = plan.SpeedKmh(plan.CeilingLevel);
            await session.StartAsync();
            await session.SetSpeedAsync(WalkKmh);
            Set(BeepPhase.Countdown);
            await waitUntil(clock() + CountdownSeconds, cancel.Token);

            await session.SetSpeedAsync(plan.SpeedKmh(1));
            startedAt = clock();
            Set(BeepPhase.Running);
            for (var level = 2; level <= plan.CeilingLevel; level++)
            {
                await waitUntil(startedAt + LevelStart(level), cancel.Token);
                await session.SetSpeedAsync(plan.SpeedKmh(level));
                Changed?.Invoke();
            }
            await waitUntil(startedAt + TotalSeconds, cancel.Token);
            requested ??= BeepStop.Ceiling;
        }
        catch (OperationCanceledException) { }
        catch (TreadmillException problem) when (session.State is not TreadmillState.Running) { requested ??= problem.Result is null ? BeepStop.Disconnected : BeepStop.Runner; StopProblem = problem.Message; }
        catch (TreadmillException problem) { requested ??= BeepStop.Runner; StopProblem = problem.Message; }
        finally { session.StoppedExternally -= OnExternal; }

        var why = requested ?? BeepStop.Runner;
        if (Phase == BeepPhase.Running) elapsed = Math.Min(clock() - startedAt, TotalSeconds);
        var attempt = Phase is BeepPhase.Running ? plan.Result(elapsed, why, now?.Invoke() ?? DateTimeOffset.UtcNow, profile) : null;
        Result = attempt;
        await FinishBeltAsync(why);
        Set(BeepPhase.Finished);
        return attempt;
    }

    /// <summary>After a completed test the belt slows to a walk for a cooldown. After any stop the belt is stopped at once.</summary>
    async Task FinishBeltAsync(BeepStop why)
    {
        if (session.State != TreadmillState.Running) return;
        try
        {
            if (why == BeepStop.Ceiling)
            {
                Set(BeepPhase.Cooldown);
                await session.SetSpeedAsync(WalkKmh);
                try { await waitUntil(clock() + CooldownSeconds, cancel!.Token); } catch (OperationCanceledException) { }
            }
            await session.StopAsync();
        }
        catch (TreadmillException problem) { StopProblem = problem.Message; }
    }
}
