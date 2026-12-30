using FamilyHub.Client.Core;

internal static class FoodDiaryChecks
{
    internal static int Run()
    {
        var checks = 0;
        void Check(bool passed, string what)
        {
            checks++;
            if (!passed) throw new Exception("Food diary: " + what);
        }
        var today = new DateOnly(2026, 12, 29);
        Athlete Person(double kg, int cm, string goal, int age = 30, double? target = null) => new(today, new FitnessProfile(today.AddYears(-age), "male", cm),
            new FitnessGoal(goal, today.AddDays(-10), today.AddDays(80), kg, target), new WeightEstimate(kg, WeightSource.Setup, today), []);

        // The parts add up to the calories, and protein follows the goal.
        foreach (var goal in new[] { "lose", "cut", "bulk", "maintain" })
            foreach (var kg in new[] { 48.0, 70, 95, 140 })
                foreach (var age in new[] { 15, 30, 70 })
                {
                    var target = FoodDiary.Target(Person(kg, 178, goal, age, goal == "lose" ? kg - 5 : goal == "bulk" ? kg + 5 : null))!;
                    Check(Math.Abs(4 * target.Protein + 4 * target.Carbs + 9 * target.Fat - target.Kcal) <= 50, $"{goal} {kg} kg adds up");
                    Check(target.Protein is >= 60 and <= 180 && target.Carbs >= 100 && target.Fat >= 35, $"{goal} {kg} kg is sensible: {target}");
                }
        Check(FoodDiary.Target(Person(80, 180, "cut"))!.Protein == 160, "a cut asks for 2 g per kg");
        Check(FoodDiary.Target(Person(80, 180, "maintain"))!.Protein == 130, "holding asks for 1.6 g per kg");
        Check(FoodDiary.Target(new Athlete(today, null, null, null, [])) is null, "no target before Fitness is set up");

        // Letters are weighed by calories.
        Check(FoodDiary.Letter([("A", 100), ("E", 900)]) == "E", "a small apple does not save a big cake");
        Check(FoodDiary.Letter([("A", 500), ("C", 500)]) == "B", "A and C are B");
        Check(FoodDiary.Letter([(null, 500), ("A", 0)]) == "A", "water alone is an A");
        Check(FoodDiary.Letter([(null, 0)]) is null && FoodDiary.Letter([]) is null, "no letters, no letter");

        // Steps land on their own grid, never reach zero, and + and - undo each other on it.
        Check(FoodDiary.Next("l", 4.8, 1) == 5 && FoodDiary.Next("l", 4.8, -1) == 4.5, "4.8 l goes to 5 and 4.5");
        Check(FoodDiary.Next("piece", 1, 1) == 2 && FoodDiary.Next("piece", 1.5, 1) == 2 && FoodDiary.Next("bowl", 1, 1) == 1.5 && FoodDiary.Next("piece", 3, 1) == 4 && FoodDiary.Next("piece", 1, -1) == 0.75, "pieces");
        foreach (var unit in new[] { "piece", "g", "ml", "l", "dl", "slice" })
        {
            var amount = FoodDiary.Least(unit);
            Check(FoodDiary.Next(unit, amount, -1) == amount, unit + " stops at its least");
            for (var press = 0; press < 40; press++)
            {
                var more = FoodDiary.Next(unit, amount, 1);
                Check(more > amount && FoodDiary.Next(unit, more, -1) == amount, $"{unit}: {amount} to {more} and back");
                amount = more;
            }
        }
        // Inside a combined food a part can be left out, and comes back the same way.
        double[] Walk(string unit, double from, int direction, int presses) { var steps = new List<double>(); for (var press = 0; press < presses; press++) steps.Add(from = FoodDiary.NextPart(unit, from, direction)); return [.. steps]; }
        Check(Walk("slice", 3, -1, 6).SequenceEqual([2, 1, .5, 0, 0, 0]) && Walk("slice", 0, 1, 4).SequenceEqual([.5, 1, 2, 3]), "slices to nothing and back");
        Check(Walk("g", 15, -1, 4).SequenceEqual([10, 5, 0, 0]) && Walk("g", 0, 1, 3).SequenceEqual([5, 10, 15]), "grams to nothing and back");
        Check(FoodDiary.NextPart("piece", 1.5, -1) == 1 && FoodDiary.NextPart("piece", 1.5, 1) == 2 && FoodDiary.NextPart("bowl", .75, -1) == .5 && FoodDiary.NextPart("bowl", .75, 1) == 1 && FoodDiary.NextPart("l", .1, -1) == 0, "odd amounts land on halves and wholes");
        var sum = new FoodValues(100, 5, 10, 4) + new FoodValues(50, 1, 2, 3, 1, 1, 1, .5) * 2;
        Check(sum == new FoodValues(200, 7, 14, 10, 2, 2, 2, 1), "values add up, unknown ones as nothing");
        Check(FoodDiary.Grid(new(2026, 12, 9)) == new DateOnly(2026, 11, 30) && FoodDiary.Grid(new(2027, 2, 1)) == new DateOnly(2027, 2, 1), "a calendar starts on a Monday");
        return checks;
    }
}
