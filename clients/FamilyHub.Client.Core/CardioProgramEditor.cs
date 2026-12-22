namespace FamilyHub.Client.Core;

public sealed class CardioProgramEditor
{
    public const int MaxBlocks = 40, MaxRunSeconds = 43200;
    public const double MaxRunKcal = 20000;
    public static readonly CardioBlock DefaultBlock = new(300, 4);

    readonly List<Row> rows = [];
    int nextId;

    public sealed record Row(int Id, CardioBlock Block)
    {
        public string Control(string action) => $"cb-{Id}-{action}";
    }

    public IReadOnlyList<Row> Rows => rows;
    public int IndexOf(int id) => rows.FindIndex(row => row.Id == id);
    public string Name { get; set; } = "";
    public bool CanAdd => rows.Count < MaxBlocks;
    public CardioProgram Program => new(Name.Trim(), rows.Select(row => row.Block).ToArray());

    public void Load(CardioProgram program)
    {
        Name = program.Name;
        rows.Clear();
        foreach (var block in program.Blocks) Add(block);
        Normalize();
    }

    /// <summary>A section can be linked to the next one when neither belongs to a repeated pair yet.</summary>
    public bool CanLink(int index) => index >= 0 && index + 1 < rows.Count && rows[index].Block.Repeats <= 1 && rows[index + 1].Block.Repeats <= 1 && !SecondOfPair(index);
    public bool SecondOfPair(int index) => index > 0 && rows[index - 1].Block.Repeats > 1;

    /// <summary>Sets how many times a section and the next one alternate; 1 unlinks them.</summary>
    public bool SetRepeats(int index, int repeats)
    {
        if (index < 0 || index + 1 >= rows.Count || repeats is < 1 or > TreadmillPrograms.MaxRepeats) return false;
        if (rows[index].Block.Repeats <= 1 && !CanLink(index)) return false;
        rows[index] = rows[index] with { Block = rows[index].Block with { Repeats = repeats } };
        return true;
    }

    /// <summary>The first section of the pair the repeat control works on for a chosen section: its own pair, else it and the next one, else it and the one before.</summary>
    public int PairAt(int index) => SecondOfPair(index) || index >= 0 && rows[index].Block.Repeats <= 1 && !CanLink(index) && CanLink(index - 1) ? index - 1 : index;

    public bool CanRepeatMore(int index) => PairAt(index) is >= 0 and var at &&
        (rows[at].Block.Repeats > 1 ? rows[at].Block.Repeats < TreadmillPrograms.MaxRepeats : CanLink(at) || CanAdd);

    /// <summary>One repeat more. A section with nothing free beside it, such as the last one after a repeated pair, gets an easy walk to alternate with.</summary>
    public bool RepeatMore(int index)
    {
        if (!CanRepeatMore(index)) return false;
        var at = PairAt(index);
        var block = rows[at].Block;
        if (block.Repeats <= 1 && !CanLink(at))
            rows.Insert(at + 1, new Row(++nextId, new CardioBlock(Math.Min(block.Seconds, 120), Math.Min(block.SpeedKmh, DefaultBlock.SpeedKmh))));
        return SetRepeats(at, block.Repeats + 1);
    }

    // A link needs a next section and cannot start on the second half of another pair.
    void Normalize()
    {
        for (var index = 0; index < rows.Count; index++)
        {
            var linked = rows[index].Block.Repeats > 1;
            if (linked && (index + 1 >= rows.Count || SecondOfPair(index))) rows[index] = rows[index] with { Block = rows[index].Block with { Repeats = 1 } };
            else if (linked && rows[index + 1].Block.Repeats > 1) rows[index + 1] = rows[index + 1] with { Block = rows[index + 1].Block with { Repeats = 1 } };
        }
    }

    public Row? Add(CardioBlock block)
    {
        if (!CanAdd) return null;
        var row = new Row(++nextId, block);
        rows.Add(row);
        return row;
    }

    public Row? Duplicate(int index)
    {
        if (!CanAdd) return null;
        var row = new Row(++nextId, rows[index].Block);
        rows.Insert(index + 1, row);
        return row;
    }

    public bool Move(int index, int offset)
    {
        var target = index + offset;
        if (target < 0 || target >= rows.Count) return false;
        var row = rows[index];
        rows.RemoveAt(index);
        rows.Insert(target, row);
        Normalize();
        return true;
    }

    // Editing a section keeps its link; removing one ends the pair it belonged to.
    public void Update(int index, CardioBlock block) => rows[index] = rows[index] with { Block = block with { Repeats = rows[index].Block.Repeats } };
    public void Remove(int index)
    {
        if (SecondOfPair(index)) rows[index - 1] = rows[index - 1] with { Block = rows[index - 1].Block with { Repeats = 1 } };
        rows.RemoveAt(index);
        Normalize();
    }

    public static bool ValidBlock(CardioBlock block) =>
        block.Seconds is >= 10 and <= 14400 &&
        block.SpeedKmh is >= 0.5 and <= 25 &&
        Math.Abs(block.SpeedKmh * 10 - Math.Round(block.SpeedKmh * 10)) < 1e-8 &&
        block.InclinePercent is >= 0 and <= 15 &&
        block.Repeats is >= 1 and <= TreadmillPrograms.MaxRepeats;

    public static bool ValidProgram(CardioProgram program) =>
        program.Name.Trim().Length is >= 1 and <= 40 &&
        program.Blocks.Count is >= 1 and <= MaxBlocks && program.Blocks.All(ValidBlock);

    public static bool ValidRunWeight(double kg) => kg is >= 20 and <= 300;
}
