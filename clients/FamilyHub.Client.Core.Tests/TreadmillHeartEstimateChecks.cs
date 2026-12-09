using FamilyHub.Client.Core;

static class TreadmillHeartEstimateChecks
{
    internal static int Run()
    {
        var easy = new CardioBlock(300, 3);
        var hill = new CardioBlock(300, 6, 8);
        var profile = new TreadmillHeartEstimate(40, "female", 60);
        var baseline = new TreadmillHeartEstimate(40, "female");
        var history = new TreadmillHeartEstimate(40, "female", 60, [new(hill, 151), new(easy, 0)]);
        Assert(profile.Bpm(easy) < baseline.Bpm(easy), "The estimate uses the profile's resting pulse.");
        Assert(profile.Bpm(hill) > profile.Bpm(easy), "A hill raises the estimate.");
        Assert(Math.Abs(history.Bpm(hill) - 151) < 0.001, "A valid measured sample takes precedence.");
        Assert(profile.Level(new("Empty", [])) == 0, "Empty plans have no numerical level.");
        Assert(profile.Level(new("Hill", [hill])) > profile.Level(new("Walk", [easy])), "Level reflects the program's load.");
        Assert(profile.Level(new("Walk with a hill", [easy with { Seconds = 1800 }, hill])) < profile.Level(new("Hill", [hill])),
            "Longer easy sections lower the time-weighted level.");
        return 6;
    }

    static void Assert(bool condition, string message)
    {
        if (!condition) throw new InvalidOperationException(message);
    }
}
