namespace FamilyHub.Client.Core;

public sealed class CardioRunner(TreadmillSession session, CardioProgram program, double kg, IBeepClock clock,
    Func<DateTimeOffset>? now = null)
{
    public enum Ending { Completed, User, SafetyKey, LinkLost, CommandFailed }

    sealed record StopSignal(Ending Reason, double At);
    /// <summary>The running section. Block holds the speed now; SegmentAt is when that speed began (heart rate control can
    /// change it mid-section) and SegmentKcal the energy spent in the section before then.</summary>
    sealed record BlockState(int Index, CardioBlock Block, double StartedAt, int PreviousSeconds, double PreviousKcal,
        double PreviousKm, double SegmentAt, double SegmentKcal = 0, double SegmentKm = 0,
        double? PausedAt = null, bool Adjusted = false);

    readonly CancellationTokenSource stop = new();
    readonly SemaphoreSlim belt = new(1, 1);
    TaskCompletionSource? resumed;
    volatile bool resuming;
    StopSignal? signal;
    BlockState? active;
    bool started, stopAttemptedWhileRunning;

    public event Action? Changed;
    public Ending EndedBy { get; private set; }
    public bool StopUnconfirmed { get; private set; }
    public CardioRun? Result { get; private set; }
    public bool Finished { get; private set; }
    public bool Paused => Volatile.Read(ref active)?.PausedAt is not null;
    public bool Stopping => Volatile.Read(ref signal) is not null;

    /// <summary>With a target, the belt speed follows the heart rate (<see cref="HeartRateControl"/>). HeartRate returns the
    /// latest reading, or null when there is no fresh one.</summary>
    public HeartRateTarget? Target { get; init; }
    public Func<int?>? HeartRate { get; init; }
    public int Age { get; init; } = 30;

    public static CardioProgram SupportedProgram(TreadmillSession session, CardioProgram program)
    {
        var speeds = session.Speeds with
        {
            MaxKmh = Math.Min(session.Speeds.MaxKmh, Math.Max(session.SpeedLimitKmh, session.Speeds.MinKmh))
        };
        return program with
        {
            Blocks = program.Blocks.Select(block => block with
            {
                SpeedKmh = speeds.Clamp(block.SpeedKmh),
                InclinePercent = session.CanSetIncline ? session.Inclines.Clamp(block.InclinePercent) : 0
            }).ToArray()
        };
    }

    public (int Index, CardioBlock Block, int SecondsLeft, double Kcal, double Km)? Position
    {
        get
        {
            if (Volatile.Read(ref active) is not { } current) return null;
            var elapsed = BlockSeconds(current);
            return (current.Index, current.Block, (int)Math.Ceiling(current.Block.Seconds - elapsed),
                current.PreviousKcal + BlockKcal(current, elapsed), current.PreviousKm + BlockKm(current, elapsed));
        }
    }

    public void RequestStop() => Request(Ending.User);

    void Request(Ending reason)
    {
        var requested = new StopSignal(reason, clock.Now());
        if (Interlocked.CompareExchange(ref signal, requested, null) is not null) return;
        try { stop.Cancel(); } catch (ObjectDisposedException) { }
    }

    void OnExternal(TreadmillStop reason) => Request(reason switch
    {
        TreadmillStop.SafetyKey => Ending.SafetyKey,
        TreadmillStop.LinkLost => Ending.LinkLost,
        _ => Ending.User
    });

    void OnSessionChanged()
    {
        if (session.State is TreadmillState.Lost or TreadmillState.Disconnected) Request(Ending.LinkLost);
        if (session.State == TreadmillState.Running && Paused && !resuming) Request(Ending.User);
    }

    double BlockSeconds(BlockState block) =>
        Math.Clamp((block.PausedAt ?? Volatile.Read(ref signal)?.At ?? clock.Now()) - block.StartedAt, 0, block.Block.Seconds);

    double BlockKcal(BlockState block, double elapsed) =>
        block.SegmentKcal + Energy(block.Block, Math.Max(0, elapsed - (block.SegmentAt - block.StartedAt)));

    static double BlockKm(BlockState block, double elapsed) =>
        block.SegmentKm + block.Block.SpeedKmh * Math.Max(0, elapsed - (block.SegmentAt - block.StartedAt)) / 3600;

    double Energy(CardioBlock block, double seconds) =>
        CardioProgram.Met(block.SpeedKmh, block.InclinePercent) * kg * seconds / 3600;

    public async Task<CardioRun?> RunAsync()
    {
        if (started) throw new InvalidOperationException("Run already started.");
        started = true;
        var when = now?.Invoke() ?? DateTimeOffset.UtcNow;
        var startAttempted = false;
        var beltStarted = false;
        session.StoppedExternally += OnExternal;
        session.Changed += OnSessionChanged;
        try
        {
            var supported = SupportedProgram(session, program);
            if (session.State != TreadmillState.Ready || !CardioProgramEditor.ValidProgram(program) ||
                !CardioProgramEditor.ValidRunWeight(kg) || supported.TotalSeconds > CardioProgramEditor.MaxRunSeconds ||
                supported.Kilocalories(kg) > CardioProgramEditor.MaxRunKcal)
                throw new InvalidOperationException("The program cannot start.");

            var token = stop.Token;
            token.ThrowIfCancellationRequested();
            startAttempted = true;
            await session.StartAsync(token);
            beltStarted = true;
            await BeltMovingAsync(token);

            var seconds = 0;
            var kcal = 0.0;
            var km = 0.0;
            for (var index = 0; index < program.Blocks.Count; index++)
            {
                var block = program.Blocks[index];
                await belt.WaitAsync(token);
                try
                {
                    CheckRunning(token);
                    var speed = await session.SetSpeedAsync(block.SpeedKmh, token);
                    CheckRunning(token);
                    var incline = await session.SetInclineAsync(block.InclinePercent, token);
                    CheckRunning(token);
                    var applied = block with { SpeedKmh = speed, InclinePercent = incline };
                    var startedAt = clock.Now();
                    Volatile.Write(ref active, new BlockState(index, applied, startedAt, seconds, kcal, km, startedAt));
                }
                finally { belt.Release(); }

                Changed?.Invoke();
                await HoldSpeedAsync(block.SpeedKmh, index + 1 < program.Blocks.Count ? program.Blocks[index + 1] : null, token);
                var finished = Volatile.Read(ref active)!;
                seconds += block.Seconds;
                kcal += BlockKcal(finished, block.Seconds);
                km += BlockKm(finished, block.Seconds);
            }
            Request(Ending.Completed);
        }
        catch (OperationCanceledException) when (stop.IsCancellationRequested) { }
        catch (Exception)
        {
            Request(session.State is TreadmillState.Lost or TreadmillState.Disconnected ? Ending.LinkLost : Ending.CommandFailed);
        }
        finally
        {
            await belt.WaitAsync();
            try
            {
                EndedBy = Volatile.Read(ref signal)?.Reason ?? Ending.CommandFailed;
                if (active is { } block)
                {
                    var elapsed = EndedBy == Ending.Completed ? block.Block.Seconds : BlockSeconds(block);
                    Result = new(when, program.Name.Trim(), Math.Max(1, (int)Math.Floor(block.PreviousSeconds + elapsed)),
                        Math.Min(CardioProgramEditor.MaxRunKcal, block.PreviousKcal + BlockKcal(block, elapsed)), kg, EndedBy != Ending.Completed);
                }
                else if (beltStarted)
                {
                    Result = new(when, program.Name.Trim(), 1, 0, kg, true);
                }

                if (startAttempted && (session.State is TreadmillState.Running or TreadmillState.Paused || !beltStarted && session.State == TreadmillState.Ready))
                    await RetryStopAsync();
                session.StoppedExternally -= OnExternal;
                session.Changed -= OnSessionChanged;
                stop.Dispose();
                Finished = true;
            }
            finally { belt.Release(); }
            Changed?.Invoke();
        }
        return Result;
    }

    /// <summary>
    /// Some treadmills count down for a few seconds after Start and ignore speed sent meanwhile, so the first speed waits
    /// until the belt reports movement, for up to eight seconds.
    /// </summary>
    async Task BeltMovingAsync(CancellationToken token)
    {
        var until = clock.Now() + 8;
        while (clock.Now() < until && !(session.Reading?.SpeedKmh > 0))
        {
            await clock.WaitUntil(Math.Min(until, clock.Now() + 0.25), token);
            CheckRunning(token);
        }
    }

    /// <summary>
    /// How long before a faster, flatter section the incline starts to go down: a deck takes about 2 seconds a percent, so a run after
    /// a steep walk would otherwise start uphill (owner, 23 Dec 2026: 15 to 30 seconds). At most 30 seconds and half the section.
    /// </summary>
    public static double LowerEarly(CardioBlock current, CardioBlock next) => next.SpeedKmh > current.SpeedKmh && current.InclinePercent - next.InclinePercent >= 1
        ? Math.Min(Math.Min(30, current.Seconds / 2.0), 2 * (current.InclinePercent - next.InclinePercent)) : 0;

    /// <summary>
    /// Waits out a block, with the incline on its way to the next one near the end (<see cref="LowerEarly"/>). In its first twelve seconds the speed is sent again, up to three times, when the belt reports a
    /// different speed; after that, changes made on the treadmill's own console are left alone. With a heart rate target
    /// the speed follows the heart rate instead (<see cref="HeartRateControl.Next"/>).
    /// </summary>
    async Task HoldSpeedAsync(double planned, CardioBlock? after, CancellationToken token)
    {
        var lastSent = 0.0;
        var lastChange = 0.0;
        var resent = 0;
        var lowered = after is null || !session.CanSetIncline;
        var flatter = after is null ? 0 : session.Inclines.Clamp(after.InclinePercent);
        while (true)
        {
            Task? waitForResume;
            double waitUntil;
            await belt.WaitAsync(token);
            try
            {
                var current = Volatile.Read(ref active)!;
                waitForResume = resumed?.Task;
                var elapsed = BlockSeconds(current);
                waitUntil = Math.Min(current.StartedAt + current.Block.Seconds, clock.Now() + 2);
                var lead = lowered ? 0 : LowerEarly(current.Block, after! with { InclinePercent = flatter });
                if (lead > 0 && current.Block.Seconds - lead > elapsed) waitUntil = Math.Min(waitUntil, current.StartedAt + current.Block.Seconds - lead);
                if (waitForResume is null)
                {
                    CheckRunning(token);
                    if (elapsed >= current.Block.Seconds) return;
                    if (lead > 0 && elapsed >= current.Block.Seconds - lead - 1e-6)
                    {
                        lowered = true;
                        var down = await session.SetInclineAsync(flatter, token);
                        CheckRunning(token);
                        UpdateSegment(current, current.Block with { InclinePercent = down });
                        current = Volatile.Read(ref active)!;
                        Changed?.Invoke();
                    }
                    var speed = current.Block.SpeedKmh;
                    if (Target is { } target &&
                        HeartRateControl.Next(target, Age, planned, speed, HeartRate?.Invoke(), elapsed, elapsed - lastChange) is { } next)
                    {
                        var applied = await session.SetSpeedAsync(next, token);
                        CheckRunning(token);
                        lastSent = lastChange = BlockSeconds(current);
                        UpdateSegment(current, current.Block with { SpeedKmh = applied });
                        Changed?.Invoke();
                    }
                    else if (!current.Adjusted && resent < 3 && elapsed <= 12 && elapsed - lastSent >= 3 &&
                        session.Reading?.SpeedKmh is { } actual && Math.Abs(actual - speed) > 0.25)
                    {
                        await session.SetSpeedAsync(speed, token);
                        lastSent = BlockSeconds(current);
                        resent++;
                    }
                }
            }
            finally { belt.Release(); }

            if (waitForResume is not null) await waitForResume.WaitAsync(token);
            else await clock.WaitUntil(waitUntil, token);
        }
    }

    public Task TogglePauseAsync() => ControlAsync(async (current, token) =>
    {
        if (current.PausedAt is { } pausedAt)
        {
            if (session.State != TreadmillState.Paused) throw new InvalidOperationException("The belt left the paused state.");
            resuming = true;
            try
            {
                await session.StartAsync(token);
                CheckRunning(token);
                await BeltMovingAsync(token);
                CheckRunning(token);
                await session.SetSpeedAsync(current.Block.SpeedKmh, token);
                CheckRunning(token);
                await session.SetInclineAsync(current.Block.InclinePercent, token);
                CheckRunning(token);
                var held = clock.Now() - pausedAt;
                Volatile.Write(ref active, current with
                {
                    StartedAt = current.StartedAt + held, SegmentAt = current.SegmentAt + held, PausedAt = null
                });
                resumed?.TrySetResult();
                resumed = null;
            }
            finally { resuming = false; }
        }
        else
        {
            CheckRunning(token);
            await session.PauseAsync(token);
            token.ThrowIfCancellationRequested();
            if (session.State != TreadmillState.Paused) throw new InvalidOperationException("The belt did not pause.");
            resumed = new(TaskCreationOptions.RunContinuationsAsynchronously);
            Volatile.Write(ref active, current with { PausedAt = clock.Now() });
        }
    });

    public Task StepAsync(bool incline, int direction) => ControlAsync(async (current, token) =>
    {
        if (current.PausedAt is not null || incline && !session.CanSetIncline) return;
        CheckRunning(token);
        var block = current.Block;
        var updated = incline
            ? block with { InclinePercent = await session.SetInclineAsync(block.InclinePercent + direction * Math.Max(.5, session.Inclines.StepPercent), token) }
            : block with { SpeedKmh = await session.SetSpeedAsync(block.SpeedKmh + direction * Math.Max(.5, session.Speeds.StepKmh), token) };
        CheckRunning(token);
        UpdateSegment(current, updated, adjustSpeed: !incline);
    });

    void UpdateSegment(BlockState current, CardioBlock block, bool adjustSpeed = false)
    {
        var elapsed = BlockSeconds(current);
        Volatile.Write(ref active, current with
        {
            Block = block, SegmentAt = current.StartedAt + elapsed, SegmentKcal = BlockKcal(current, elapsed),
            SegmentKm = BlockKm(current, elapsed), Adjusted = current.Adjusted || adjustSpeed
        });
    }

    async Task ControlAsync(Func<BlockState, CancellationToken, Task> action)
    {
        await belt.WaitAsync();
        try
        {
            if (Stopping || Finished || Volatile.Read(ref active) is not { } current || BlockSeconds(current) >= current.Block.Seconds) return;
            await action(current, stop.Token);
        }
        catch (OperationCanceledException) when (Stopping) { }
        catch (Exception)
        {
            Request(session.State is TreadmillState.Lost or TreadmillState.Disconnected ? Ending.LinkLost : Ending.CommandFailed);
        }
        finally { belt.Release(); }
        Changed?.Invoke();
    }

    void CheckRunning(CancellationToken token)
    {
        token.ThrowIfCancellationRequested();
        if (session.State != TreadmillState.Running) throw new InvalidOperationException("The belt stopped.");
    }

    public async Task RetryStopAsync()
    {
        if (StopUnconfirmed && BeltStoppedExternally())
        {
            StopUnconfirmed = false;
            return;
        }
        stopAttemptedWhileRunning |= session.State is TreadmillState.Running or TreadmillState.Paused;
        try
        {
            await session.StopAsync();
            StopUnconfirmed = false;
        }
        catch (Exception)
        {
            StopUnconfirmed = !BeltStoppedExternally();
        }
    }

    bool BeltStoppedExternally() => stopAttemptedWhileRunning && session.State == TreadmillState.Ready &&
        session.LastStop is TreadmillStop.SafetyKey or TreadmillStop.User;
}
