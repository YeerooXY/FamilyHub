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

    public IHeartRateTransport Transport => transport;

    public async Task ConnectAsync(string deviceId, CancellationToken cancel = default)
    {
        if (State is HeartRateState.Connected or HeartRateState.Connecting && DeviceId == deviceId) return;
        if (State == HeartRateState.Connected) await DisconnectAsync();
        if (!listening) { transport.ConnectionLost += Lost; listening = true; }
        DeviceId = deviceId; Bpm = null; Battery = null;
        Set(HeartRateState.Connecting);
        try
        {
            await transport.ConnectAsync(deviceId, bpm => { if (DeviceId == deviceId) { Bpm = bpm; ReadAt = Environment.TickCount64; Changed?.Invoke(); } }, cancel);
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
        Set(HeartRateState.Disconnected);
        Bpm = null;
        await transport.DisconnectAsync();
    }

    void Lost() { Bpm = null; Set(HeartRateState.Lost); }

    void Set(HeartRateState state) { State = state; Changed?.Invoke(); }
}
