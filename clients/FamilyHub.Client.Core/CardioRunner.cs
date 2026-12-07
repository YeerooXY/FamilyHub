namespace FamilyHub.Client.Core;

public sealed class CardioRunner(TreadmillSession session, CardioProgram program, double kg, IBeepClock clock,
    Func<DateTimeOffset>? now = null)
{
    public enum Ending { Completed, User, SafetyKey, LinkLost, CommandFailed }

    sealed record StopSignal(Ending Reason, double At);
    sealed record BlockState(int Index, CardioBlock Block, double StartedAt, int PreviousSeconds, double PreviousKcal);

    readonly CancellationTokenSource stop = new();
    StopSignal? signal;
    BlockState? active;
    bool started, stopAttemptedWhileRunning;

    public event Action? Changed;
    public Ending EndedBy { get; private set; }
    public bool StopUnconfirmed { get; private set; }
    public CardioRun? Result { get; private set; }
    public bool Finished { get; private set; }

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
                InclinePercent = session.Inclines.Clamp(block.InclinePercent)
            }).ToArray()
        };
    }

    public (int Index, CardioBlock Block, int SecondsLeft, double Kcal)? Position
    {
        get
        {
            if (Volatile.Read(ref active) is not { } current) return null;
            var elapsed = BlockSeconds(current);
            return (current.Index, current.Block, (int)Math.Ceiling(current.Block.Seconds - elapsed),
                current.PreviousKcal + Energy(current.Block, elapsed));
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
    }

    double BlockSeconds(BlockState block) =>
        Math.Clamp((Volatile.Read(ref signal)?.At ?? clock.Now()) - block.StartedAt, 0, block.Block.Seconds);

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
            for (var index = 0; index < program.Blocks.Count; index++)
            {
                var block = program.Blocks[index];
                CheckRunning(token);
                var speed = await session.SetSpeedAsync(block.SpeedKmh, token);
                CheckRunning(token);
                var incline = await session.SetInclineAsync(block.InclinePercent, token);
                CheckRunning(token);
                var applied = block with { SpeedKmh = speed, InclinePercent = incline };
                var current = new BlockState(index, applied, clock.Now(), seconds, kcal);
                Volatile.Write(ref active, current);
                Changed?.Invoke();
                await HoldSpeedAsync(current, speed, token);
                seconds += block.Seconds;
                kcal += Energy(applied, block.Seconds);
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
            EndedBy = Volatile.Read(ref signal)?.Reason ?? Ending.CommandFailed;
            if (active is { } block)
            {
                var elapsed = EndedBy == Ending.Completed ? block.Block.Seconds : BlockSeconds(block);
                Result = new(when, program.Name.Trim(), Math.Max(1, (int)Math.Floor(block.PreviousSeconds + elapsed)),
                    Math.Min(CardioProgramEditor.MaxRunKcal, block.PreviousKcal + Energy(block.Block, elapsed)), kg, EndedBy != Ending.Completed);
            }
            else if (beltStarted)
            {
                Result = new(when, program.Name.Trim(), 1, 0, kg, true);
            }

            if (startAttempted && (session.State == TreadmillState.Running || !beltStarted && session.State == TreadmillState.Ready))
                await RetryStopAsync();
            session.StoppedExternally -= OnExternal;
            session.Changed -= OnSessionChanged;
            stop.Dispose();
            Finished = true;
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
    /// Waits out a block. In its first twelve seconds the speed is sent again, up to three times, when the belt reports a
    /// different speed; after that, changes made on the treadmill's own console are left alone.
    /// </summary>
    async Task HoldSpeedAsync(BlockState current, double speed, CancellationToken token)
    {
        var end = current.StartedAt + current.Block.Seconds;
        var lastSent = clock.Now();
        var resent = 0;
        while (clock.Now() < end)
        {
            await clock.WaitUntil(Math.Min(end, clock.Now() + 2), token);
            CheckRunning(token);
            var now = clock.Now();
            if (resent < 3 && now - current.StartedAt <= 12 && now - lastSent >= 3 && now < end &&
                session.Reading?.SpeedKmh is { } actual && Math.Abs(actual - speed) > 0.25)
            {
                await session.SetSpeedAsync(speed, token);
                lastSent = clock.Now();
                resent++;
            }
        }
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
        stopAttemptedWhileRunning |= session.State == TreadmillState.Running;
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
