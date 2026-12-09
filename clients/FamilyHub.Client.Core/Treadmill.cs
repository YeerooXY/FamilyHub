namespace FamilyHub.Client.Core;

/// <summary>Speed limits a treadmill reports on the Supported Speed Range characteristic (0x2AD4).</summary>
public readonly record struct SpeedRange(double MinKmh, double MaxKmh, double StepKmh)
{
    /// <summary>Limits advertised by the YK-ET1801B; used until the treadmill's own values are read.</summary>
    public static SpeedRange Default { get; } = new(0.8, 20.0, 0.1);

    /// <summary>Limits a requested speed to the range and snaps it to the treadmill's step.</summary>
    public double Clamp(double kmh) =>
        Math.Min(MaxKmh, Math.Round(Math.Round((Math.Clamp(kmh, MinKmh, MaxKmh) - MinKmh) / StepKmh) * StepKmh + MinKmh, 2));
}

/// <summary>Incline limits from the Supported Inclination Range characteristic (0x2AD5).</summary>
public readonly record struct InclineRange(double MinPercent, double MaxPercent, double StepPercent)
{
    public static InclineRange Default { get; } = new(0, 15, 1);

    public double Clamp(double percent) => Math.Min(MaxPercent, Math.Max(MinPercent, Math.Round(percent / StepPercent) * StepPercent));
}

/// <summary>One decoded Treadmill Data notification (0x2ACD). Fields the treadmill omits stay null.</summary>
public sealed record TreadmillReading(double? SpeedKmh, int? DistanceMeters, double? InclinePercent,
    int? EnergyKcal, int? HeartRate, int? ElapsedSeconds);

public enum FtmsResult : byte { Success = 1, NotSupported = 2, InvalidParameter = 3, Failed = 4, NotPermitted = 5 }

/// <summary>Fitness Machine Service (Bluetooth 0x1826) messages, verified against a YK-ET1801B.</summary>
public static class Ftms
{
    public const string ServiceUuid = "00001826-0000-1000-8000-00805f9b34fb";
    public const string TreadmillDataUuid = "00002acd-0000-1000-8000-00805f9b34fb";
    public const string ControlPointUuid = "00002ad9-0000-1000-8000-00805f9b34fb";
    public const string FeatureUuid = "00002acc-0000-1000-8000-00805f9b34fb";
    public const string SpeedRangeUuid = "00002ad4-0000-1000-8000-00805f9b34fb";
    public const string InclineRangeUuid = "00002ad5-0000-1000-8000-00805f9b34fb";
    public const string MachineStatusUuid = "00002ada-0000-1000-8000-00805f9b34fb";

    public static byte[] RequestControl() => [0x00];
    public static byte[] Start() => [0x07];
    public static byte[] Stop() => [0x08, 0x01];
    public static byte[] Pause() => [0x08, 0x02];

    /// <summary>Always three bytes. The treadmill accepts a one-byte value and then shows a wrong speed.</summary>
    public static byte[] SetSpeed(double kmh, SpeedRange range)
    {
        var units = (ushort)Math.Round(range.Clamp(kmh) * 100);
        return [0x02, (byte)units, (byte)(units >> 8)];
    }

    public static byte[] SetIncline(double percent, InclineRange range)
    {
        var units = (short)Math.Round(range.Clamp(percent) * 10);
        return [0x03, (byte)units, (byte)(units >> 8)];
    }

    /// <summary>Reads the indication the Control Point sends after each command: 0x80, command, result.</summary>
    public static bool TryParseResponse(ReadOnlySpan<byte> data, out byte command, out FtmsResult result)
    {
        command = 0; result = FtmsResult.Failed;
        if (data.Length < 3 || data[0] != 0x80) return false;
        command = data[1];
        result = Enum.IsDefined(typeof(FtmsResult), data[2]) ? (FtmsResult)data[2] : FtmsResult.Failed;
        return true;
    }

    public static bool TryParseSpeedRange(ReadOnlySpan<byte> data, out SpeedRange range)
    {
        range = default;
        if (data.Length < 6) return false;
        var min = U16(data, 0) / 100.0; var max = U16(data, 2) / 100.0; var step = U16(data, 4) / 100.0;
        if (step <= 0 || max < min) return false;
        range = new SpeedRange(min, max, step);
        return true;
    }

    public static bool TryParseInclineRange(ReadOnlySpan<byte> data, out InclineRange range)
    {
        range = default;
        if (data.Length < 6) return false;
        var min = S16(data, 0) / 10.0; var max = S16(data, 2) / 10.0; var step = U16(data, 4) / 10.0;
        if (step <= 0 || max < min) return false;
        range = new InclineRange(min, max, step);
        return true;
    }

    /// <summary>Decodes Treadmill Data. Flag bits say which optional fields follow, in bit order.</summary>
    public static bool TryParseTreadmillData(ReadOnlySpan<byte> data, out TreadmillReading reading)
    {
        reading = new(null, null, null, null, null, null);
        if (data.Length < 2) return false;
        int flags = U16(data, 0), at = 2;
        double? speed = null; int? distance = null, energy = null, heart = null, elapsed = null; double? incline = null;
        if ((flags & 0x0001) == 0) { if (!Has(data, at, 2)) return false; speed = U16(data, at) / 100.0; at += 2; }
        if ((flags & 0x0002) != 0) { if (!Has(data, at, 2)) return false; at += 2; }
        if ((flags & 0x0004) != 0) { if (!Has(data, at, 3)) return false; distance = data[at] | data[at + 1] << 8 | data[at + 2] << 16; at += 3; }
        if ((flags & 0x0008) != 0) { if (!Has(data, at, 4)) return false; incline = S16(data, at) / 10.0; at += 4; }
        if ((flags & 0x0010) != 0) { if (!Has(data, at, 4)) return false; at += 4; }
        if ((flags & 0x0020) != 0) { if (!Has(data, at, 1)) return false; at += 1; }
        if ((flags & 0x0040) != 0) { if (!Has(data, at, 1)) return false; at += 1; }
        if ((flags & 0x0080) != 0) { if (!Has(data, at, 5)) return false; var kcal = U16(data, at); energy = kcal == 0xFFFF ? null : kcal; at += 5; }
        if ((flags & 0x0100) != 0) { if (!Has(data, at, 1)) return false; heart = data[at] == 0 ? null : data[at]; at += 1; }
        if ((flags & 0x0200) != 0) { if (!Has(data, at, 1)) return false; at += 1; }
        if ((flags & 0x0400) != 0) { if (!Has(data, at, 2)) return false; elapsed = U16(data, at); at += 2; }
        reading = new(speed, distance, incline, energy, heart, elapsed);
        return true;
    }

    static bool Has(ReadOnlySpan<byte> d, int at, int bytes) => at + bytes <= d.Length;
    static int U16(ReadOnlySpan<byte> d, int i) => d[i] | d[i + 1] << 8;
    static int S16(ReadOnlySpan<byte> d, int i) => (short)(d[i] | d[i + 1] << 8);
}
