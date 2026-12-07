using FamilyHub.Client.Core;

namespace MusicPopupHost;

/// <summary>A pretend heart rate strap and watch: scanning finds both, and a connected one beats around 140 bpm.</summary>
public sealed class HeartRateFixture : IHeartRateTransport
{
    Timer? beat;
    int tick;
    public event Action? ConnectionLost;

    public Task<IReadOnlyList<FoundDevice>> ScanAsync(TimeSpan duration, CancellationToken cancel) =>
        Task.FromResult<IReadOnlyList<FoundDevice>>(FitnessFixture.Mode == "empty" ? [] : [new("fixture-strap", "Polar H10 8A1B2C", -48), new("fixture-watch", "Forerunner 265", -61)]);

    public Task ConnectAsync(string deviceId, Action<int> onBpm, CancellationToken cancel)
    {
        beat?.Dispose();
        beat = new Timer(_ => onBpm(138 + (tick++ % 5)), null, 0, 1000);
        return Task.CompletedTask;
    }

    public Task<int?> BatteryAsync(CancellationToken cancel) => Task.FromResult<int?>(85);

    public Task DisconnectAsync() { beat?.Dispose(); beat = null; return Task.CompletedTask; }

    public void Lose() { beat?.Dispose(); beat = null; ConnectionLost?.Invoke(); }
}
