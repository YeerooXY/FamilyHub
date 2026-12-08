namespace FamilyHub.Client.Core;

/// <summary>One stretch of a cardio program: how long, how fast and how steep. Repeats above 1 means this stretch and the next
/// alternate that many times (2 minutes easy, 1 minute hard, six times); TreadmillPrograms.Expand turns it into the run.</summary>
public sealed record CardioBlock(int Seconds, double SpeedKmh, double InclinePercent = 0, int Repeats = 1);

/// <summary>A cardio program built from blocks, for example walking, running, then walking again.</summary>
public sealed record CardioProgram(string Name, IReadOnlyList<CardioBlock> Blocks)
{
    public int TotalSeconds => Blocks.Sum(b => b.Seconds);

    /// <summary>The block running after a number of seconds, with its index and the seconds left in it. Null when finished.</summary>
    public (int Index, CardioBlock Block, int SecondsLeft)? At(double elapsedSeconds)
    {
        var clock = 0;
        for (var i = 0; i < Blocks.Count; i++)
        {
            clock += Blocks[i].Seconds;
            if (elapsedSeconds < clock) return (i, Blocks[i], (int)Math.Ceiling(clock - elapsedSeconds));
        }
        return null;
    }

    /// <summary>Estimated energy for a body weight, from the ACSM walking and running equations. An estimate, not a measurement.</summary>
    public double Kilocalories(double weightKg, double? elapsedSeconds = null)
    {
        var left = elapsedSeconds ?? double.MaxValue; var total = 0.0;
        foreach (var block in Blocks)
        {
            var seconds = Math.Min(block.Seconds, Math.Max(0, left)); left -= block.Seconds;
            total += Met(block.SpeedKmh, block.InclinePercent) * weightKg * seconds / 3600.0;
        }
        return total;
    }

    /// <summary>Metabolic equivalents at a speed and incline. Walking below 8 km/h, running from 8 km/h.</summary>
    public static double Met(double speedKmh, double inclinePercent)
    {
        var metersPerMinute = speedKmh * 1000 / 60; var grade = inclinePercent / 100;
        var oxygen = speedKmh < 8 ? 0.1 * metersPerMinute + 1.8 * metersPerMinute * grade + 3.5
                                   : 0.2 * metersPerMinute + 0.9 * metersPerMinute * grade + 3.5;
        return oxygen / 3.5;
    }
}
