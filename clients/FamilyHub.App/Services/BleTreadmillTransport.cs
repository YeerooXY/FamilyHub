#if ANDROID || IOS
using FamilyHub.Client.Core;
using Plugin.BLE;
using Plugin.BLE.Abstractions.Contracts;
using Plugin.BLE.Abstractions.EventArgs;

namespace FamilyHub.App.Services;

/// <summary>Talks to a treadmill over Bluetooth Low Energy on Android and iPhone.</summary>
public sealed class BleTreadmillTransport : ITreadmillTransport
{
    readonly IAdapter adapter = CrossBluetoothLE.Current.Adapter;
    readonly Dictionary<string, IDevice> found = [];
    IDevice? device;
    IService? fitness;
    readonly Dictionary<string, ICharacteristic> characteristics = [];

    public event Action? ConnectionLost;

    public BleTreadmillTransport() => adapter.DeviceConnectionLost += OnLost;

    /// <summary>Asks for the Bluetooth permission the platform needs. Android before 12 asks for location instead.</summary>
    public static async Task<bool> AllowedAsync()
    {
        PermissionStatus status;
#if ANDROID
        status = OperatingSystem.IsAndroidVersionAtLeast(31)
            ? await Permissions.RequestAsync<Permissions.Bluetooth>()
            : await Permissions.RequestAsync<Permissions.LocationWhenInUse>();
#else
        status = await Permissions.RequestAsync<Permissions.Bluetooth>();
#endif
        return status == PermissionStatus.Granted;
    }

    public async Task<IReadOnlyList<TreadmillDevice>> ScanAsync(TimeSpan duration, CancellationToken cancel)
    {
        if (!await AllowedAsync()) throw new TreadmillException("Bluetooth is not allowed for FamilyHub. Allow it in the phone settings and try again.");
        if (CrossBluetoothLE.Current.State != BluetoothState.On) throw new TreadmillException("Turn Bluetooth on and try again.");
        found.Clear();
        void Seen(object? sender, DeviceEventArgs e)
        {
            if (e.Device.Name is { Length: > 0 } name && name.StartsWith("FS-", StringComparison.OrdinalIgnoreCase))
                found[e.Device.Id.ToString()] = e.Device;
        }
        adapter.DeviceDiscovered += Seen;
        try
        {
            using var timer = CancellationTokenSource.CreateLinkedTokenSource(cancel);
            timer.CancelAfter(duration);
            try { await adapter.StartScanningForDevicesAsync(cancellationToken: timer.Token); }
            catch (OperationCanceledException) when (!cancel.IsCancellationRequested) { }
        }
        finally { adapter.DeviceDiscovered -= Seen; await adapter.StopScanningForDevicesAsync(); }
        return [.. found.Values.OrderByDescending(d => d.Rssi).Select(d => new TreadmillDevice(d.Id.ToString(), d.Name, d.Rssi))];
    }

    public async Task ConnectAsync(string deviceId, CancellationToken cancel)
    {
        if (!found.TryGetValue(deviceId, out var target)) throw new TreadmillException("The treadmill was not found. Scan again.");
        await adapter.ConnectToDeviceAsync(target, cancellationToken: cancel);
        device = target;
        fitness = await target.GetServiceAsync(Guid.Parse(Ftms.ServiceUuid), cancel)
            ?? throw new TreadmillException("This device does not offer the standard treadmill controls.");
        characteristics.Clear();
    }

    public async Task DisconnectAsync()
    {
        var current = device; device = null; fitness = null; characteristics.Clear();
        if (current is not null) await adapter.DisconnectDeviceAsync(current);
    }

    public async Task<byte[]?> ReadAsync(string characteristicUuid, CancellationToken cancel)
    {
        var characteristic = await Find(characteristicUuid, cancel);
        if (characteristic is null) return null;
        var (data, code) = await characteristic.ReadAsync(cancel);
        return code == 0 ? data : null;
    }

    public async Task SubscribeAsync(string characteristicUuid, Action<byte[]> onValue, CancellationToken cancel)
    {
        var characteristic = await Find(characteristicUuid, cancel) ?? throw new TreadmillException("The treadmill is missing a control the app needs.");
        characteristic.ValueUpdated += (_, e) => onValue(e.Characteristic.Value ?? []);
        await characteristic.StartUpdatesAsync(cancel);
    }

    public async Task WriteControlAsync(byte[] data, CancellationToken cancel)
    {
        var characteristic = await Find(Ftms.ControlPointUuid, cancel) ?? throw new TreadmillException("The treadmill is missing a control the app needs.");
        await characteristic.WriteAsync(data, cancel);
    }

    async Task<ICharacteristic?> Find(string uuid, CancellationToken cancel)
    {
        if (characteristics.TryGetValue(uuid, out var known)) return known;
        if (fitness is null) return null;
        var characteristic = await fitness.GetCharacteristicAsync(Guid.Parse(uuid));
        if (characteristic is not null) characteristics[uuid] = characteristic;
        return characteristic;
    }

    void OnLost(object? sender, DeviceErrorEventArgs e)
    {
        if (device is not null && e.Device.Id == device.Id) ConnectionLost?.Invoke();
    }
}
#endif
