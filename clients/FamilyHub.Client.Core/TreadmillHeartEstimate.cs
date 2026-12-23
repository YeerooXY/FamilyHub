namespace FamilyHub.Client.Core;

/// <summary>Estimates exercise heart rate from similar past treadmill samples or the profile's heart rate reserve.</summary>
public sealed class TreadmillHeartEstimate(int age, string? sex, int? restingBpm = null,
    IEnumerable<TreadmillHeartSample>? history = null)
{
    readonly int age = Math.Clamp(age, 13, 100);
    readonly int resting = Math.Clamp(restingBpm ?? CardioEffort.RestingBpm, 35, 110);
    readonly TreadmillHeartSample[] samples = (history ?? [])
        .Where(sample => sample.Bpm is >= 35 and <= 240 && CardioProgramEditor.ValidBlock(sample.Block)).ToArray();

    public double Bpm(CardioBlock block)
    {
        var met = CardioProgram.Met(block.SpeedKmh, block.InclinePercent);
        var nearby = samples.Select(sample => (sample.Bpm, Distance:
                Math.Abs(CardioProgram.Met(sample.Block.SpeedKmh, sample.Block.InclinePercent) - met)))
            .OrderBy(sample => sample.Distance).Take(5).ToArray();
        if (nearby.Length > 0)
            return nearby.Sum(sample => sample.Bpm / (0.25 + sample.Distance))
                / nearby.Sum(sample => 1 / (0.25 + sample.Distance));

        return resting + CardioEffort.Reserve(block, age, sex) * (CardioEffort.MaxBpm(age) - resting);
    }

    public double Effort(double bpm) => Math.Clamp((bpm - resting) / (CardioEffort.MaxBpm(age) - resting), 0, 1);

    /// <summary>The highest expected heart rate and the person's maximum when a section gets near it, else null.</summary>
    public (int Peak, int Max)? Warning(CardioProgram program)
    {
        if (program.Blocks.Count == 0) return null;
        var peak = (int)Math.Round(program.Blocks.Max(Bpm));
        return High(peak) ? (peak, CardioEffort.MaxBpm(age)) : null;
    }

    /// <summary>A section would need the person's maximum heart rate.</summary>
    public bool AtMaximum(CardioBlock block) => Effort(Bpm(block)) >= 1;

    public bool High(double bpm) => bpm >= CardioEffort.HighBpm(age);

    public int Level(CardioProgram program) => program.TotalSeconds == 0 ? 0
        : Math.Min(5, 1 + (int)(5 * program.Blocks.Sum(block => block.Seconds * Effort(Bpm(block))) / program.TotalSeconds));
}

public sealed record TreadmillHeartSample(CardioBlock Block, int Bpm);
