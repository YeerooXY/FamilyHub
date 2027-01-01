using FamilyHub.Client.Core;

namespace MusicPopupHost;

/// <summary>A pretend heart rate strap and watch: scanning finds both, and a connected one beats four times a second in waves between 116 and 164 bpm.</summary>
public sealed class HeartRateFixture : IHeartRateTransport
{
    Timer? beat;
    int tick;
    public event Action? ConnectionLost;

    public async Task<IReadOnlyList<FoundDevice>> ScanAsync(TimeSpan duration, CancellationToken cancel)
    {
        if (FitnessFixture.Mode == "no-bluetooth") throw new InvalidOperationException("Turn Bluetooth on and try again.");
        if (FitnessFixture.Mode == "slow-search") await Task.Delay(1500, cancel);
        return FitnessFixture.Mode == "empty" ? [] : [new("fixture-strap", "Polar H10 8A1B2C", -48), new("fixture-watch", "Forerunner 265", -61)];
    }

    public Task ConnectAsync(string deviceId, Action<int> onBpm, CancellationToken cancel)
    {
        beat?.Dispose();
        beat = new Timer(_ => onBpm((int)Math.Round(140 + 14 * Math.Sin(tick / 3.0 - 1.5) + 10 * Math.Sin(tick++ / 9.0 - 1.5))), null, 0, 250);
        return Task.CompletedTask;
    }

    public Task<int?> BatteryAsync(CancellationToken cancel) => Task.FromResult<int?>(85);

    public Task DisconnectAsync() { beat?.Dispose(); beat = null; return Task.CompletedTask; }

    public void Lose() { beat?.Dispose(); beat = null; ConnectionLost?.Invoke(); }
}
