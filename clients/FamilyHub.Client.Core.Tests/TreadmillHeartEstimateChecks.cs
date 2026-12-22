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
        var young = new TreadmillHeartEstimate(20, "male");
        Assert(young.Warning(new("Walk", [easy])) is null, "A walk brings no heart rate warning.");
        Assert(young.Warning(new("Sprint", [easy, new(60, 16)])) is { Peak: >= 175, Max: 194 }, "One section near the maximum is enough for the warning.");
        for (var age = 15; age <= 80; age += 5)
        {
            // Level 5 is an average near the maximum, so a level 5 program always warns.
            var person = new TreadmillHeartEstimate(age, "female");
            for (var speed = 3.0; speed <= 20; speed++)
            {
                var program = new CardioProgram("x", [new(600, speed)]);
                Assert(person.Level(program) < 5 || person.Effort(person.Bpm(program.Blocks[0])) < 0.86 || person.Warning(program) is not null, $"Level 5 at {age} and {speed} km/h warns.");
            }
        }
        return 9;
    }

    static void Assert(bool condition, string message)
    {
        if (!condition) throw new InvalidOperationException(message);
    }
}
