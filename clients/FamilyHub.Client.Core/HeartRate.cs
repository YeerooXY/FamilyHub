namespace FamilyHub.Client.Core;

/// <summary>A Bluetooth device found while scanning.</summary>
public sealed record FoundDevice(string Id, string Name, int Rssi);

/// <summary>
/// A heart rate source over Bluetooth: a chest strap, or a watch that broadcasts its heart rate (Garmin, Polar, Coros and
/// others can; an Apple Watch cannot). They all use the standard Heart Rate service, and most report a battery level.
/// </summary>
public interface IHeartRateTransport
{
    Task<IReadOnlyList<FoundDevice>> ScanAsync(TimeSpan duration, CancellationToken cancel);
    /// <summary>Connects and calls onBpm for every heart rate message.</summary>
    Task ConnectAsync(string deviceId, Action<int> onBpm, CancellationToken cancel);
    /// <summary>The battery level in percent, or null when the device does not report one.</summary>
    Task<int?> BatteryAsync(CancellationToken cancel);
    Task DisconnectAsync();
    event Action? ConnectionLost;
}

public static class HeartRateMath
{
    public const string ServiceUuid = "0000180d-0000-1000-8000-00805f9b34fb", MeasurementUuid = "00002a37-0000-1000-8000-00805f9b34fb",
        BatteryServiceUuid = "0000180f-0000-1000-8000-00805f9b34fb", BatteryLevelUuid = "00002a19-0000-1000-8000-00805f9b34fb";

    /// <summary>The beats per minute in a Heart Rate Measurement: one byte, or two when the first flag bit is set.</summary>
    public static int? Bpm(byte[]? value)
    {
        if (value is null || value.Length < 2) return null;
        var wide = (value[0] & 1) != 0;
        if (wide && value.Length < 3) return null;
        var bpm = wide ? value[1] | value[2] << 8 : value[1];
        return bpm is > 0 and < 260 ? bpm : null;
    }

    /// <summary>A battery level byte as percent.</summary>
    public static int? Battery(byte[]? value) => value is { Length: > 0 } && value[0] <= 100 ? value[0] : null;

    /// <summary>A watch by its advertised name, otherwise a chest strap.</summary>
    public static string KindOf(string name) =>
        new[] { "watch", "forerunner", "fenix", "fēnix", "venu", "vivoactive", "instinct", "epix", "polar ignite", "polar vantage", "polar grit", "pacer", "coros", "suunto", "amazfit", "galaxy", "pixel" }
            .Any(word => name.Contains(word, StringComparison.OrdinalIgnoreCase)) ? "watch" : "strap";
}

/// <summary>The average and highest heart rate over an exercise, a workout or a run.</summary>
public sealed record HeartStats(int Average, int Max);

public enum HeartRateState { Disconnected, Connecting, Connected, Lost }

/// <summary>One heart rate source at a time: its state, the latest heart rate and its battery level.</summary>
public sealed class HeartRateSession(IHeartRateTransport transport)
{
    public HeartRateState State { get; private set; } = HeartRateState.Disconnected;
    public string? DeviceId { get; private set; }
    public int? Bpm { get; private set; }
    public int? Battery { get; private set; }
    /// <summary>When the latest heart rate arrived, in Environment.TickCount64 milliseconds.</summary>
    public long ReadAt { get; private set; }
    public event Action? Changed;
    bool listening;
    int reconnects;

    /// <summary>Readings older than this are not shown: a watch that stops sending leaves a number that is no longer true.</summary>
    public const long FreshMs = 10_000;
    /// <summary>The latest heart rate while it is fresh and the link is up, otherwise null.</summary>
    public int? FreshBpm => State == HeartRateState.Connected && Bpm is { } bpm && Environment.TickCount64 - ReadAt <= FreshMs ? bpm : null;
    /// <summary>While true (a workout is open), a dropped link is retried with growing waits: 2, 4, 8, 15, then every 30 seconds.</summary>
    public bool KeepConnected { get; set; }
    /// <summary>The waits before each retry, for tests.</summary>
    public Func<int, TimeSpan> RetryDelay { get; set; } = attempt => TimeSpan.FromSeconds(attempt switch { 0 => 2, 1 => 4, 2 => 8, 3 => 15, _ => 30 });

    public IHeartRateTransport Transport => transport;

    /// <summary>Fewer readings than this say too little about an exercise.</summary>
    public const int MinReadings = 5;
    // About six hours at one reading a second; kept across a dropped link and a change of device.
    const int MaxReadings = 21_600;
    readonly Queue<(DateTimeOffset At, int Bpm)> readings = new();

    /// <summary>The average and highest reading between two moments; null without enough readings.</summary>
    public HeartStats? Between(DateTimeOffset from, DateTimeOffset to)
    {
        List<int> found;
        lock (readings) found = readings.Where(item => item.At >= from && item.At <= to).Select(item => item.Bpm).ToList();
        return found.Count < MinReadings ? null : new((int)Math.Round(found.Average(), MidpointRounding.AwayFromZero), found.Max());
    }

    /// <summary>The readings between two moments as a line to draw; null without enough of them.</summary>
    public HeartTrace? Trace(DateTimeOffset from, DateTimeOffset to)
    {
        List<(DateTimeOffset At, int Bpm)> found;
        lock (readings) found = readings.Where(item => item.At >= from && item.At <= to).ToList();
        return HeartTrace.From(found, from, to);
    }

    /// <summary>A heart rate from a machine's own sensor, such as the treadmill's grips; a strap or watch that is sending goes first.</summary>
    public void Note(int bpm) { if (FreshBpm is null) Keep(bpm); }

    void Read(int bpm)
    {
        Bpm = bpm; ReadAt = Environment.TickCount64;
        Keep(bpm);
        Changed?.Invoke();
    }

    void Keep(int bpm)
    {
        // The server takes 25 to 250; anything else is a sensor without skin contact.
        if (bpm is >= 25 and <= 250)
            lock (readings)
            {
                readings.Enqueue((DateTimeOffset.UtcNow, bpm));
                if (readings.Count > MaxReadings) readings.Dequeue();
            }
    }

    public async Task ConnectAsync(string deviceId, CancellationToken cancel = default)
    {
        if (State is HeartRateState.Connected or HeartRateState.Connecting && DeviceId == deviceId) return;
        if (State == HeartRateState.Connected) await DisconnectAsync();
        if (!listening) { transport.ConnectionLost += Lost; listening = true; }
        DeviceId = deviceId; Bpm = null; Battery = null;
        Set(HeartRateState.Connecting);
        try
        {
            await transport.ConnectAsync(deviceId, bpm => { if (DeviceId == deviceId) Read(bpm); }, cancel);
            Battery = await transport.BatteryAsync(cancel);
            Set(HeartRateState.Connected);
        }
        catch
        {
            Set(HeartRateState.Disconnected);
            throw;
        }
    }

    public async Task DisconnectAsync()
    {
        reconnects++;
        Set(HeartRateState.Disconnected);
        Bpm = null;
        await transport.DisconnectAsync();
    }

    void Lost()
    {
        // A link closed on purpose is not lost.
        if (State is HeartRateState.Disconnected) return;
        Bpm = null; Set(HeartRateState.Lost);
        if (KeepConnected && DeviceId is { } id) _ = Reconnect(id);
    }

    async Task Reconnect(string id)
    {
        var round = ++reconnects;
        for (var attempt = 0; KeepConnected && round == reconnects && DeviceId == id && State is HeartRateState.Lost or HeartRateState.Disconnected; attempt++)
        {
            await Task.Delay(RetryDelay(attempt));
            if (!KeepConnected || round != reconnects || DeviceId != id || State is HeartRateState.Connected or HeartRateState.Connecting) return;
            try { await ConnectAsync(id); return; }
            catch (Exception) { Set(HeartRateState.Lost); }
        }
    }

    void Set(HeartRateState state) { State = state; Changed?.Invoke(); }
}
