using FamilyHub.Client.Core;

namespace MusicPopupHost;

/// <summary>A pretend treadmill: answers control commands like the YK-ET1801B and reports live data after each one.</summary>
public sealed class FitnessFixture : ITreadmillTransport
{
    public static FitnessFixture? Current { get; private set; }
    public static string Mode = "normal";
    Action<byte[]>? data, control;
    double speed, incline;
    bool running;
    public readonly List<string> Writes = [];
    public event Action? ConnectionLost;

    public FitnessFixture() => Current = this;

    public object State => new { speed, incline, running, writes = Writes.ToArray() };

    public Task<IReadOnlyList<TreadmillDevice>> ScanAsync(TimeSpan duration, CancellationToken cancel) =>
        Task.FromResult<IReadOnlyList<TreadmillDevice>>(Mode == "empty" ? [] : [new("fixture-treadmill", "FS-26BC5F", -50)]);

    public Task ConnectAsync(string deviceId, CancellationToken cancel) => Task.CompletedTask;
    public Task DisconnectAsync() => Task.CompletedTask;

    public Task<byte[]?> ReadAsync(string uuid, CancellationToken cancel) => Task.FromResult<byte[]?>(uuid switch
    {
        Ftms.SpeedRangeUuid => [0x50, 0x00, 0xD0, 0x07, 0x0A, 0x00],
        Ftms.InclineRangeUuid => [0x00, 0x00, 0x96, 0x00, 0x0A, 0x00],
        Ftms.FeatureUuid when Mode == "no-incline" => [0, 0, 0, 0, 0, 0, 0, 0],
        _ => null
    });

    public Task SubscribeAsync(string uuid, Action<byte[]> onValue, CancellationToken cancel)
    {
        if (uuid == Ftms.TreadmillDataUuid) data = onValue;
        else if (uuid == Ftms.ControlPointUuid) control = onValue;
        return Task.CompletedTask;
    }

    public Task WriteControlAsync(byte[] command, CancellationToken cancel)
    {
        Writes.Add(Convert.ToHexString(command));
        if (Mode == "silent") return Task.CompletedTask;
        var refuse = Mode == "refuse" && command[0] == 0x02;
        control?.Invoke([0x80, command[0], (byte)(refuse ? 0x05 : 0x01)]);
        if (refuse) return Task.CompletedTask;
        switch (command[0])
        {
            case 0x07: running = true; speed = .8; break;
            case 0x08: running = false; speed = 0; break;
            case 0x02 when command.Length == 3: speed = (command[1] | command[2] << 8) / 100.0; break;
            case 0x03 when command.Length == 3: incline = (short)(command[1] | command[2] << 8) / 10.0; break;
        }
        var kmh = (ushort)Math.Round(speed * 100); var tenths = (short)Math.Round(incline * 10);
        data?.Invoke([0x0C, 0x04, (byte)kmh, (byte)(kmh >> 8), 0xD2, 0x04, 0x00, (byte)tenths, (byte)(tenths >> 8), 0x00, 0x00, 0x84, 0x03]);
        return Task.CompletedTask;
    }

    public void Lose() => ConnectionLost?.Invoke();
}
