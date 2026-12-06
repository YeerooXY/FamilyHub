namespace FamilyHub.Client.Core;

public static class CardioProfile
{
    public static IEnumerable<(int Seconds, double SpeedKmh)> Points(CardioProgram program)
    {
        var seconds = 0;
        foreach (var block in program.Blocks)
        {
            yield return (seconds, block.SpeedKmh);
            seconds += block.Seconds;
            yield return (seconds, block.SpeedKmh);
        }
    }
}
