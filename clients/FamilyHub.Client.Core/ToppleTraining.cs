namespace FamilyHub.Client.Core;

public static partial class ToppleTraining
{
    /// <summary>The board that has to be solved in its fewest moves.</summary>
    public static bool CountsMoves(TrainingStrategy strategy) => strategy.Id == "fewest";

    public static ToppleBoard Lesson(TrainingStrategy strategy, int board)
    {
        var parts = strategy.Boards[board].Split('|');
        var at = parts[1].Split(',').Select(int.Parse).ToArray();
        var made = new ToppleBoard($"training-{strategy.Id}-{board}", ToppleLevel.Easy, parts[0].Split('/'), new(at[0], at[1], ToppleLie.Upright), 0);
        return made with { Best = Topple.Solve(made, made.Start)!.Count };
    }
}
