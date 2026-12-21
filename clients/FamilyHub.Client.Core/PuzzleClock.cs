namespace FamilyHub.Client.Core;

/// <summary>Foreground elapsed time since the last saved puzzle time.</summary>
public sealed class PuzzleClock
{
    private long? started;
    public bool Visible { get; set; }
    public bool Running => started.HasValue;
    public long Elapsed(long saved, long now) => saved + (started is { } start ? Math.Max(0, now - start) : 0);

    public void Resume(bool appActive, bool solved, long now)
    {
        if (Visible && appActive && !solved) started ??= now;
    }

    public long Pause(long saved, long now)
    {
        var elapsed = Elapsed(saved, now);
        started = null;
        return elapsed;
    }
}
