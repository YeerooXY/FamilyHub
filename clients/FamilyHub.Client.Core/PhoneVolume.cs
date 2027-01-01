namespace FamilyHub.Client.Core;

/// <summary>
/// The music volume of a phone itself, the one its buttons change, for the other devices of its person. It has only a few steps,
/// often fifteen: what was asked for stays the answer while the phone is on that step, so a slider elsewhere does not jump.
/// </summary>
public abstract class PhoneVolume
{
    private (double Level, int Step)? asked;

    /// <summary>The highest step, or 0 where the volume is fixed.</summary>
    protected abstract int Steps { get; }
    protected abstract int Step { get; set; }

    /// <summary>From 0 to 1; null where it cannot be changed.</summary>
    public double? Level
    {
        get
        {
            var steps = Steps;
            if (steps <= 0) return null;
            var step = Step;
            return asked is { } last && last.Step == step ? last.Level : Math.Round(Math.Clamp((double)step / steps, 0, 1), 2);
        }
    }

    public void Set(double level)
    {
        var steps = Steps;
        if (steps <= 0 || !double.IsFinite(level)) return;
        level = Math.Clamp(level, 0, 1);
        // Quiet is not silent: anything above 0 can be heard.
        var step = level == 0 ? 0 : Math.Max(1, (int)Math.Round(level * steps));
        if (step != Step) Step = step;
        asked = (level, step);
    }
}
