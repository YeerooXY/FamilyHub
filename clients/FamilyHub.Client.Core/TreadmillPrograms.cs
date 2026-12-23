namespace FamilyHub.Client.Core;

/// <summary>Helpers for treadmill programs: the default, the 30 second warm-up, difficulty steps, names and a goal-based preset.</summary>
public static class TreadmillPrograms
{
    public const int WarmupSeconds = 30;
    public const double WarmupSpeedKmh = 3.0;

    public static CardioProgram Default => new("Walk 5 km/h", [new CardioBlock(300, 5)]);

    public const int MaxRepeats = 20;

    /// <summary>The sections as they run: a linked pair is written out once per repeat. Sources gives each run section's place in the program.</summary>
    public static (CardioProgram Program, IReadOnlyList<int> Sources) Expand(CardioProgram program)
    {
        var blocks = new List<CardioBlock>(); var sources = new List<int>();
        for (var index = 0; index < program.Blocks.Count; index++)
        {
            var block = program.Blocks[index];
            if (block.Repeats > 1 && index + 1 < program.Blocks.Count)
            {
                var next = program.Blocks[index + 1] with { Repeats = 1 };
                for (var round = 0; round < block.Repeats; round++)
                {
                    blocks.Add(block with { Repeats = 1 }); sources.Add(index);
                    blocks.Add(next); sources.Add(index + 1);
                }
                index++;
            }
            else { blocks.Add(block with { Repeats = 1 }); sources.Add(index); }
        }
        return (program with { Blocks = blocks }, sources);
    }

    /// <summary>The program as it runs: a 30 second easy warm-up first, at most the first block's speed and never steeper than 0 percent.</summary>
    public static CardioProgram WithWarmup(CardioProgram program)
    {
        if (program.Blocks.Count == 0) return program;
        var speed = Math.Min(WarmupSpeedKmh, program.Blocks[0].SpeedKmh);
        return program with { Blocks = [new CardioBlock(WarmupSeconds, Math.Max(0.5, speed), 0), .. program.Blocks] };
    }

    /// <summary>One small step: speeds move by about 4 percent (at least 0.1 km/h) and inclines by half a percent where the block already climbs or is fast.
    /// With three or more sections the first and last are the warm-up and cool-down, and they stay as they are.</summary>
    public static CardioProgram Step(CardioProgram program, int direction)
    {
        var last = program.Blocks.Count - 1;
        var blocks = program.Blocks.Select((block, index) =>
        {
            if (last >= 2 && (index == 0 || index == last)) return block;
            var change = Math.Max(0.1, Math.Round(block.SpeedKmh * 0.04, 1));
            var speed = Math.Round(Math.Clamp(block.SpeedKmh + direction * change, 0.5, 25), 1);
            var incline = block.InclinePercent;
            if (direction > 0 && block.SpeedKmh >= 4) incline += 0.5;
            else if (direction < 0 && incline > 0) incline -= 0.5;
            return block with { SpeedKmh = speed, InclinePercent = Math.Clamp(incline, 0, 15) };
        }).ToList();
        return program with { Blocks = blocks };
    }

    /// <summary>
    /// Each stretch with its start and phase: with three or more stretches the first warms up and the last cools down;
    /// between them a climb is a hill, a stretch faster than the start is faster, and the rest are steady.
    /// </summary>
    public static IReadOnlyList<(int Start, CardioBlock Block, string Phase)> Phases(CardioProgram program)
    {
        var result = new List<(int, CardioBlock, string)>();
        if (program.Blocks.Count == 0) return result;
        var start = 0;
        var first = program.Blocks[0].SpeedKmh;
        for (var index = 0; index < program.Blocks.Count; index++)
        {
            var block = program.Blocks[index];
            var ends = program.Blocks.Count > 2;
            var phase = ends && index == 0 ? "warm" : ends && index == program.Blocks.Count - 1 ? "cool"
                : block.InclinePercent > 0 ? "hill" : block.SpeedKmh > first ? "fast" : "steady";
            result.Add((start, block, phase));
            start += block.Seconds;
        }
        return result;
    }

    /// <summary>The kind of session by its top speed and shape: run, jog intervals, jog, incline walk or walk.</summary>
    public static string Kind(CardioProgram program)
    {
        if (program.Blocks.Count == 0) return "walk";
        var peak = program.Blocks.Max(block => block.SpeedKmh);
        if (peak >= 8) return "run";
        if (peak >= 5.5) return program.Blocks.Count > 1 ? "jog intervals" : "jog";
        return program.Blocks.Any(block => block.InclinePercent > 0) ? "incline walk" : "walk";
    }

    /// <summary>One small step harder ("Level up"), kept within what the treadmill can do.</summary>
    public static CardioProgram LevelUp(CardioProgram program, SpeedRange speeds, InclineRange inclines)
    {
        var harder = Step(program, 1);
        return harder with { Blocks = harder.Blocks.Select(block => block with { SpeedKmh = speeds.Clamp(block.SpeedKmh), InclinePercent = inclines.Clamp(block.InclinePercent) }).ToList() };
    }

    /// <summary>The program one difficulty level easier or harder: small steps until the level changes, within what the treadmill can do.
    /// Without an incline range the inclines stay. A section that would become too hard stays as it is. Null when no step reaches another level.</summary>
    public static CardioProgram? ChangeLevel(CardioProgram program, int direction, SpeedRange speeds, InclineRange? inclines, Func<CardioProgram, int> level, Func<CardioBlock, bool> tooHard)
    {
        var start = level(program);
        if (start == 0 || start + direction is < 1 or > 5) return null;
        var now = program;
        for (var step = 0; step < 100; step++)
        {
            var stepped = Step(now, direction);
            var next = stepped with
            {
                Blocks = stepped.Blocks.Select((block, index) =>
                {
                    var before = now.Blocks[index];
                    if (before == block) return block;
                    var moved = block with
                    {
                        SpeedKmh = Math.Round(Math.Clamp(speeds.Clamp(block.SpeedKmh), 0.5, 25), 1),
                        InclinePercent = inclines is { } range ? Math.Clamp(range.Clamp(block.InclinePercent), 0, 15) : before.InclinePercent
                    };
                    return direction > 0 && tooHard(moved) ? before : moved;
                }).ToList()
            };
            if (next.Blocks.SequenceEqual(now.Blocks)) return null;
            now = next;
            if ((level(now) - start) * direction > 0) return now;
        }
        return null;
    }

    /// <summary>The energy estimate as a range, about 15 percent either side, in steps of ten.</summary>
    public static (double Low, double High) KcalRange(CardioProgram program, double kg)
    {
        var kcal = program.Kilocalories(kg);
        return (Math.Floor(kcal * 0.85 / 10) * 10, Math.Ceiling(kcal * 1.15 / 10) * 10);
    }

    /// <summary>A new session to start editing: five easy minutes, ten at a jog, five to cool down.</summary>
    public static CardioProgram Starter => new("New session", [new CardioBlock(300, 4.5), new CardioBlock(600, 6.5), new CardioBlock(300, 4.5)]);

    /// <summary>A readable name for a program, such as "Run 8 km/h, 25 min".</summary>
    public static string NameFor(CardioProgram program)
    {
        if (program.Blocks.Count == 0) return "Treadmill";
        var peak = program.Blocks.Max(block => block.SpeedKmh);
        var minutes = Math.Max(1, (int)Math.Round(program.TotalSeconds / 60.0));
        var kind = peak >= 8 ? "Run" : peak >= 5.5 ? "Jog" : "Walk";
        var steps = program.Blocks.Count > 1 ? " intervals" : "";
        return string.Create(System.Globalization.CultureInfo.InvariantCulture, $"{kind}{steps} {peak:0.#} km/h, {minutes} min");
    }

    /// <summary>
    /// A suggested session for the goal, sized so its estimated energy stays within the calories the day can spare.
    /// Losing weight gets longer steady work with hill intervals; bulking or strength days get a short easy walk.
    /// </summary>
    public static CardioProgram Preset(string goal, double kg, double kcalBudget)
    {
        var blocks = goal switch
        {
            "lose" or "cut" => new List<CardioBlock> { new(300, 5.5), new(120, 7, 0), new(180, 5.5, 4), new(120, 7), new(180, 5.5, 4), new(300, 5) },
            _ => [new CardioBlock(600, 4.5, 2)]
        };
        var program = new CardioProgram("", blocks);
        // Too hungry for the day: drop blocks from the end until the estimate fits (never below one block).
        while (program.Blocks.Count > 1 && program.Kilocalories(kg) > kcalBudget)
            program = program with { Blocks = program.Blocks.Take(program.Blocks.Count - 1).ToList() };
        return program with { Name = NameFor(program) };
    }

    /// <summary>25 minutes of walking with two climbs, for someone who should not jog.</summary>
    public static CardioProgram UphillWalk(double kg, double speedKmh)
    {
        var program = new CardioProgram("", [new(300, speedKmh - 0.5), new(420, speedKmh, 4), new(180, speedKmh, 1), new(420, speedKmh, 4), new(180, speedKmh - 0.5)]);
        return program with { Name = NameFor(program) };
    }
}
