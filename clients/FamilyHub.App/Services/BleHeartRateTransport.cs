#if ANDROID || IOS
using FamilyHub.Client.Core;
using Plugin.BLE;
using Plugin.BLE.Abstractions;
using Plugin.BLE.Abstractions.Contracts;
using Plugin.BLE.Abstractions.EventArgs;

namespace FamilyHub.App.Services;

/// <summary>Reads a heart rate strap or a broadcasting watch over Bluetooth Low Energy on Android and iPhone.</summary>
public sealed class BleHeartRateTransport : IHeartRateTransport
{
    readonly IAdapter adapter = CrossBluetoothLE.Current.Adapter;
    readonly Dictionary<string, IDevice> found = [];
    IDevice? device;
    ICharacteristic? measurement;
    EventHandler<CharacteristicUpdatedEventArgs>? updated;

    public event Action? ConnectionLost;

    public BleHeartRateTransport() => adapter.DeviceConnectionLost += OnLost;

    public async Task<IReadOnlyList<FoundDevice>> ScanAsync(TimeSpan duration, CancellationToken cancel)
    {
        if (!await BleTreadmillTransport.AllowedAsync()) throw new InvalidOperationException("Bluetooth is not allowed for FamilyHub. Allow it in the phone settings and try again.");
        if (CrossBluetoothLE.Current.State != BluetoothState.On) throw new InvalidOperationException("Turn Bluetooth on and try again.");
        found.Clear();
        void Seen(object? sender, DeviceEventArgs e) { if (e.Device.Name is { Length: > 0 }) found[e.Device.Id.ToString()] = e.Device; }
        adapter.DeviceDiscovered += Seen;
        try
        {
            using var timer = CancellationTokenSource.CreateLinkedTokenSource(cancel);
            timer.CancelAfter(duration);
            // Only devices that advertise the standard Heart Rate service.
            var filter = new ScanFilterOptions { ServiceUuids = [Guid.Parse(HeartRateMath.ServiceUuid)] };
            try { await adapter.StartScanningForDevicesAsync(filter, cancellationToken: timer.Token); }
            catch (OperationCanceledException) when (!cancel.IsCancellationRequested) { }
        }
        finally { adapter.DeviceDiscovered -= Seen; await adapter.StopScanningForDevicesAsync(); }
        return [.. found.Values.OrderByDescending(d => d.Rssi).Select(d => new FoundDevice(d.Id.ToString(), d.Name, d.Rssi))];
    }

    public async Task ConnectAsync(string deviceId, Action<int> onBpm, CancellationToken cancel)
    {
        // A device paired earlier is reached by its id without scanning again.
        var target = found.TryGetValue(deviceId, out var seen) ? seen
            : await adapter.ConnectToKnownDeviceAsync(Guid.Parse(deviceId), cancellationToken: cancel);
        if (target.State != Plugin.BLE.Abstractions.DeviceState.Connected) await adapter.ConnectToDeviceAsync(target, cancellationToken: cancel);
        device = target;
        var service = await target.GetServiceAsync(Guid.Parse(HeartRateMath.ServiceUuid), cancel)
            ?? throw new InvalidOperationException("This device does not send a heart rate.");
        measurement = await service.GetCharacteristicAsync(Guid.Parse(HeartRateMath.MeasurementUuid))
            ?? throw new InvalidOperationException("This device does not send a heart rate.");
        // One handler at a time: a reconnect reuses the characteristic object, and two handlers would report every beat twice.
        if (updated is not null) measurement.ValueUpdated -= updated;
        updated = (_, e) => { if (HeartRateMath.Bpm(e.Characteristic.Value) is { } bpm) onBpm(bpm); };
        measurement.ValueUpdated += updated;
        await measurement.StartUpdatesAsync(cancel);
    }

    public async Task<int?> BatteryAsync(CancellationToken cancel)
    {
        if (device is null) return null;
        try
        {
            var service = await device.GetServiceAsync(Guid.Parse(HeartRateMath.BatteryServiceUuid), cancel);
            var level = service is null ? null : await service.GetCharacteristicAsync(Guid.Parse(HeartRateMath.BatteryLevelUuid));
            if (level is null) return null;
            var (data, code) = await level.ReadAsync(cancel);
            return code == 0 ? HeartRateMath.Battery(data) : null;
        }
        catch (Exception ex) when (ex is not OperationCanceledException) { return null; }
    }

    public async Task DisconnectAsync()
    {
        var current = device; device = null;
        if (measurement is not null)
        {
            if (updated is not null) measurement.ValueUpdated -= updated;
            try { await measurement.StopUpdatesAsync(); } catch (Exception) { }
            measurement = null; updated = null;
        }
        if (current is not null) await adapter.DisconnectDeviceAsync(current);
    }

    void OnLost(object? sender, DeviceErrorEventArgs e)
    {
        if (device is not null && e.Device.Id == device.Id) ConnectionLost?.Invoke();
    }
}
#endif
