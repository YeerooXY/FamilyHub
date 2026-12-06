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
        return true;
    }

    public void Update(int index, CardioBlock block) => rows[index] = rows[index] with { Block = block };
    public void Remove(int index) => rows.RemoveAt(index);

    public static bool ValidBlock(CardioBlock block) =>
        block.Seconds is >= 10 and <= 14400 &&
        block.SpeedKmh is >= 0.5 and <= 25 &&
        Math.Abs(block.SpeedKmh * 10 - Math.Round(block.SpeedKmh * 10)) < 1e-8 &&
        block.InclinePercent is >= 0 and <= 15;

    public static bool ValidProgram(CardioProgram program) =>
        program.Name.Trim().Length is >= 1 and <= 40 &&
        program.Blocks.Count is >= 1 and <= MaxBlocks && program.Blocks.All(ValidBlock);

    public static bool ValidRunWeight(double kg) => kg is >= 20 and <= 300;
}
