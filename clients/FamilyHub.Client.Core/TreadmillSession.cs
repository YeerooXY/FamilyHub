namespace FamilyHub.Client.Core;

public sealed record TreadmillDevice(string Id, string Name, int Rssi);

/// <summary>The Bluetooth operations a treadmill session needs. Phones implement this; tests use a fake.</summary>
public interface ITreadmillTransport
{
    Task<IReadOnlyList<TreadmillDevice>> ScanAsync(TimeSpan duration, CancellationToken cancel);
    Task ConnectAsync(string deviceId, CancellationToken cancel);
    Task DisconnectAsync();
    Task<byte[]?> ReadAsync(string characteristicUuid, CancellationToken cancel);
    /// <summary>Starts notifications or indications and calls onValue for each message.</summary>
    Task SubscribeAsync(string characteristicUuid, Action<byte[]> onValue, CancellationToken cancel);
    Task WriteControlAsync(byte[] data, CancellationToken cancel);
    event Action? ConnectionLost;
}

public enum TreadmillState { Disconnected, Connecting, Ready, Running, Lost, Paused }

public enum TreadmillStop { None, User, SafetyKey, LinkLost }

public sealed class TreadmillException(string message, FtmsResult? result = null) : Exception(message)
{
    public FtmsResult? Result { get; } = result;
}

/// <summary>
/// One connected treadmill: reads its limits, keeps the latest reading and sends speed, incline, start and stop.
/// Every speed goes through the treadmill's own range and a user speed limit before it is sent.
/// </summary>
public sealed class TreadmillSession(ITreadmillTransport transport, TimeSpan? commandTimeout = null)
{
    readonly TimeSpan timeout = commandTimeout ?? TimeSpan.FromSeconds(3);
    readonly SemaphoreSlim commands = new(1, 1);
    readonly object pendingLock = new();
    (byte Command, TaskCompletionSource<FtmsResult> Reply)? pending;

    public TreadmillState State { get; private set; } = TreadmillState.Disconnected;
    public TreadmillReading? Reading { get; private set; }
    public SpeedRange Speeds { get; private set; } = SpeedRange.Default;
    public InclineRange Inclines { get; private set; } = InclineRange.Default;
    public bool CanSetIncline { get; private set; } = true;
    public TreadmillStop LastStop { get; private set; }
    bool stopRequested, pauseRequested;

    /// <summary>The highest speed this session will ever send, whatever the caller asks for.</summary>
    public double SpeedLimitKmh { get; set; } = double.MaxValue;

    public event Action? Changed;
    /// <summary>Raised when the belt stopped without the app asking: the safety key, the console or a lost link.</summary>
    public event Action<TreadmillStop>? StoppedExternally;

    public async Task ConnectAsync(string deviceId, CancellationToken cancel = default)
    {
        Set(TreadmillState.Connecting);
        try
        {
            transport.ConnectionLost -= OnLost; transport.ConnectionLost += OnLost;
            await transport.ConnectAsync(deviceId, cancel);
            Speeds = SpeedRange.Default;
            Inclines = InclineRange.Default;
            if (await Safe(() => transport.ReadAsync(Ftms.SpeedRangeUuid, cancel)) is { } speed && Ftms.TryParseSpeedRange(speed, out var s)) Speeds = s;
            var incline = await Safe(() => transport.ReadAsync(Ftms.InclineRangeUuid, cancel));
            var hasRange = Ftms.TryParseInclineRange(incline, out var range);
            if (hasRange) Inclines = range;
            var features = await Safe(() => transport.ReadAsync(Ftms.FeatureUuid, cancel));
            // Older transports may omit the feature characteristic. Keep their existing incline behavior.
            CanSetIncline = features is not { Length: >= 8 } || (features[4] & 0x02) != 0;
            await transport.SubscribeAsync(Ftms.TreadmillDataUuid, OnData, cancel);
            await transport.SubscribeAsync(Ftms.ControlPointUuid, OnResponse, cancel);
            try { await transport.SubscribeAsync(Ftms.MachineStatusUuid, OnStatus, cancel); } catch (Exception) when (!cancel.IsCancellationRequested) { }
            await SendAsync(Ftms.RequestControl(), cancel);
            Set(TreadmillState.Ready);
        }
        catch
        {
            Set(TreadmillState.Disconnected);
            await Safe(async () => { await transport.DisconnectAsync(); return (byte[]?)null; });
            throw;
        }
    }

    public async Task StartAsync(CancellationToken cancel = default)
    {
        await SendAsync(Ftms.Start(), cancel);
        cancel.ThrowIfCancellationRequested();
        if (State == TreadmillState.Lost) throw new TreadmillException("The treadmill disconnected.");
        LastStop = TreadmillStop.None;
        Set(TreadmillState.Running);
    }

    public async Task PauseAsync(CancellationToken cancel = default)
    {
        pauseRequested = true;
        try
        {
            await SendAsync(Ftms.Pause(), cancel);
            if (State == TreadmillState.Running) Set(TreadmillState.Paused);
        }
        finally { pauseRequested = false; }
    }

    /// <summary>Stops the belt. A failed first attempt is retried once, because this must not be lost.</summary>
    public async Task StopAsync(CancellationToken cancel = default)
    {
        stopRequested = true;
        try
        {
            try { await SendAsync(Ftms.Stop(), cancel); }
            catch (Exception) when (State is TreadmillState.Running or TreadmillState.Paused or TreadmillState.Ready) { await SendAsync(Ftms.Stop(), cancel); }
            LastStop = TreadmillStop.User;
            if (State is TreadmillState.Running or TreadmillState.Paused) Set(TreadmillState.Ready);
        }
        finally { stopRequested = false; }
    }

    /// <summary>Returns the speed that was actually sent, after the range, step and limit were applied.</summary>
    public async Task<double> SetSpeedAsync(double kmh, CancellationToken cancel = default)
    {
        var range = new SpeedRange(Speeds.MinKmh, Math.Min(Speeds.MaxKmh, Math.Max(SpeedLimitKmh, Speeds.MinKmh)), Speeds.StepKmh);
        var sent = range.Clamp(kmh);
        await SendAsync(Ftms.SetSpeed(sent, range), cancel);
        return sent;
    }

    public async Task<double> SetInclineAsync(double percent, CancellationToken cancel = default)
    {
        if (!CanSetIncline) return 0;
        var sent = Inclines.Clamp(percent);
        await SendAsync(Ftms.SetIncline(sent, Inclines), cancel);
        return sent;
    }

    public async Task DisconnectAsync()
    {
        transport.ConnectionLost -= OnLost;
        await Safe(async () => { await transport.DisconnectAsync(); return (byte[]?)null; });
        Set(TreadmillState.Disconnected);
    }

    async Task SendAsync(byte[] command, CancellationToken cancel)
    {
        await commands.WaitAsync(cancel);
        try
        {
            var reply = new TaskCompletionSource<FtmsResult>(TaskCreationOptions.RunContinuationsAsynchronously);
            lock (pendingLock) pending = (command[0], reply);
            await transport.WriteControlAsync(command, cancel);
            var done = await Task.WhenAny(reply.Task, Task.Delay(timeout, cancel));
            if (done != reply.Task) throw new TreadmillException("The treadmill did not answer. Check that it is on and in range.");
            var result = await reply.Task;
            if (result != FtmsResult.Success)
                throw new TreadmillException(result switch
                {
                    FtmsResult.NotPermitted => "The treadmill refused control. Close other apps connected to it and try again.",
                    FtmsResult.InvalidParameter => "The treadmill did not accept that value.",
                    FtmsResult.NotSupported => "The treadmill does not support that action.",
                    _ => "The treadmill could not do that."
                }, result);
        }
        finally { lock (pendingLock) pending = null; commands.Release(); }
    }

    void OnResponse(byte[] data)
    {
        if (!Ftms.TryParseResponse(data, out var command, out var result)) return;
        lock (pendingLock) { if (pending is { } p && p.Command == command) p.Reply.TrySetResult(result); }
    }

    void OnData(byte[] data)
    {
        if (!Ftms.TryParseTreadmillData(data, out var reading)) return;
        Reading = reading; Changed?.Invoke();
    }

    /// <summary>Machine Status: 0x02 stopped or paused, 0x03 safety key, 0x04 started.</summary>
    void OnStatus(byte[] data)
    {
        if (data.Length == 0) return;
        switch (data[0])
        {
            case 0x03: Stopped(TreadmillStop.SafetyKey); break;
            case 0x02 when data.Length > 1 && data[1] == 0x01 && !stopRequested: Stopped(TreadmillStop.User); break;
            case 0x02 when data.Length > 1 && data[1] == 0x02 && !pauseRequested: Stopped(TreadmillStop.User); break;
            case 0x04: if (State is TreadmillState.Ready or TreadmillState.Paused) Set(TreadmillState.Running); break;
        }
    }

    void Stopped(TreadmillStop why)
    {
        if (State is not (TreadmillState.Running or TreadmillState.Paused)) return;
        LastStop = why; Set(TreadmillState.Ready); StoppedExternally?.Invoke(why);
    }

    void OnLost()
    {
        var wasRunning = State is TreadmillState.Running or TreadmillState.Paused;
        Set(TreadmillState.Lost);
        if (wasRunning) StoppedExternally?.Invoke(TreadmillStop.LinkLost);
    }

    void Set(TreadmillState state) { State = state; Changed?.Invoke(); }

    static async Task<T?> Safe<T>(Func<Task<T?>> action) where T : class
    {
        try { return await action(); } catch { return null; }
    }
}
