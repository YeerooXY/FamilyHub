using FamilyHub.Client.Core;

internal static class WordFamiliesChecks
{
    public static int Run()
    {
        var checks = 0;
        void Check(bool value, string message) { if (!value) throw new Exception(message); checks++; }

        // The bank: every level has groups, every group has at least four different words, and rule groups follow their own rule.
        var bank = WordFamilies.Bank;
        for (var level = 1; level <= 4; level++) Check(bank.Count(group => group.Level == level) >= 10, "Level " + level + " has enough groups");
        foreach (var group in bank)
        {
            Check(group.Words.Count >= 4 && group.Words.Distinct().Count() == group.Words.Count, group.Name + " has four different words");
            foreach (var word in group.Words) Check(WordFamilies.FitsOwnRule(group, word), group.Name + ": " + word + " breaks its own rule");
        }

        // A year of daily puzzles: one group per level, sixteen different words, and no word that another group in the puzzle claims.
        var start = new DateOnly(2026, 12, 13);
        var seen = new HashSet<string>();
        for (var day = 0; day < 400; day++)
        {
            var date = start.AddDays(day);
            var puzzle = WordFamilies.Daily(date);
            Check(puzzle.Groups.Select(group => group.Level).Order().SequenceEqual([1, 2, 3, 4]), "One group of each level on " + date);
            Check(puzzle.Deal.Count == 16 && puzzle.Deal.Distinct().Count() == 16, "Sixteen different words on " + date);
            foreach (var family in puzzle.Groups)
            {
                var others = bank.Where(group => puzzle.Groups.Any(other => other != family && other.Name == group.Name && other.Level == group.Level));
                foreach (var word in family.Words)
                    Check(others.All(other => !WordFamilies.Blocks(other, word)), $"{word} could also be {string.Join("/", others.Select(o => o.Name))} on {date}");
            }
            Check(WordFamilies.Daily(date).Deal.SequenceEqual(puzzle.Deal), "The daily puzzle is the same every time");
            seen.Add(string.Join(",", puzzle.Groups.Select(group => group.Name)));
        }
        Check(seen.Count >= 390, "Daily puzzles rarely repeat: " + seen.Count);
        Check(WordFamilies.Generate(WordFamilies.DailySeed(start)).Deal.SequenceEqual(WordFamilies.Daily(start).Deal), "A daily seed rebuilds its day");
        Check(!WordFamilies.Generate("free-one").Deal.SequenceEqual(WordFamilies.Generate("free-two").Deal), "Free play differs by seed");

        // Rules: hidden words, anagrams, palindromes and vowels.
        var hidden = new WordGroup(4, "Hidden", ["CARPET"], "contains=CAT,DOG");
        Check(WordFamilies.Blocks(hidden, "SCATTER") && !WordFamilies.Blocks(hidden, "HORSE"), "contains rule");
        Check(WordFamilies.Blocks(new WordGroup(4, "A", [], "anagram=PEAR"), "REAP"), "anagram rule");
        Check(WordFamilies.Blocks(new WordGroup(4, "P", [], "palindrome"), "Level") && !WordFamilies.Blocks(new WordGroup(4, "P", [], "palindrome"), "LEVER"), "palindrome rule");
        Check(WordFamilies.Plain("PÉCS") == "PECS" && WordFamilies.Plain("GYŐR") == "GYOR", "Accents are ignored by the rules");

        // A game: a found group leaves the board, three of four is one away, a repeated guess costs nothing, four mistakes lose.
        var game = new WordFamiliesGame(WordFamilies.Daily(start), true);
        var first = game.Puzzle.Groups[0];
        Check(game.Submit(first.Words.ToArray()) == (WordGuess.Found, first) && game.Remaining.Count() == 12, "A group is found");
        var second = game.Puzzle.Groups[1];
        var near = second.Words.Take(3).Append(game.Puzzle.Groups[2].Words[0]).ToArray();
        Check(game.Submit(near).Result == WordGuess.OneAway && game.Mistakes == 1, "Three of four is one away");
        Check(game.Submit(near.Reverse().ToArray()).Result == WordGuess.Repeated && game.Mistakes == 1, "A repeated guess is not a mistake");
        var saved = game.Save();
        var restored = WordFamiliesGame.Restore(saved)!;
        Check(restored.Found.SequenceEqual([first.Level]) && restored.Mistakes == 1 && restored.Remaining.SequenceEqual(game.Remaining), "A saved game restores");
        game.Shuffle(new Random(3));
        Check(game.Remaining.Order().SequenceEqual(restored.Remaining.Order()), "Shuffling keeps the same words");
        var wrong = new[] { game.Puzzle.Groups[1].Words[0], game.Puzzle.Groups[2].Words[0], game.Puzzle.Groups[3].Words[0], game.Puzzle.Groups[1].Words[1] };
        game.Submit(wrong);
        game.Submit([game.Puzzle.Groups[1].Words[0], game.Puzzle.Groups[2].Words[1], game.Puzzle.Groups[3].Words[0], game.Puzzle.Groups[1].Words[1]]);
        game.Submit([game.Puzzle.Groups[1].Words[0], game.Puzzle.Groups[2].Words[2], game.Puzzle.Groups[3].Words[0], game.Puzzle.Groups[1].Words[1]]);
        Check(game.Lost && game.Finished && game.Mistakes == 4, "Four mistakes end the game");
        Check(game.Result(DateTimeOffset.UnixEpoch).Kind == "wordfamilies" && game.Result(DateTimeOffset.UnixEpoch).DataJson.Contains("\"won\":false"), "The result goes to the server");

        // Statistics: win share, perfect games, mistakes, the daily streak and the hardest group found first.
        var today = new DateOnly(2026, 12, 20);
        WordFamiliesResult Result(DateOnly day, bool won, int mistakes, string order) =>
            new(WordFamilies.DailySeed(day), true, won, mistakes, 60000 + mistakes * 1000, order, DateTimeOffset.UnixEpoch);
        var stats = WordFamiliesStatistics.From([
            Result(today, true, 0, "4123"), Result(today.AddDays(-1), true, 2, "1234"), Result(today.AddDays(-2), true, 1, "1234"),
            Result(today.AddDays(-4), false, 4, "12"), Result(today.AddDays(-5), true, 3, "2143"),
            new("free-a", false, true, 0, 30000, "4321", DateTimeOffset.UnixEpoch)], today);
        Check(stats.Played == 6 && stats.Won == 5 && stats.WinPercent == 83 && stats.Perfect == 2, "Totals: " + stats);
        Check(stats.CurrentStreak == 3 && stats.LongestStreak == 3, "Daily streak: " + stats.CurrentStreak + "/" + stats.LongestStreak);
        Check(stats.Mistakes.SequenceEqual([2, 1, 1, 1, 1]), "Mistake counts: " + string.Join(",", stats.Mistakes));
        Check(stats.HardestFirst == 2 && stats.FastestMs == 30000, "Hardest first and fastest");
        Check(WordFamiliesStatistics.From([Result(today.AddDays(-1), true, 0, "1234")], today).CurrentStreak == 1, "Yesterday keeps the streak alive");
        Check(WordFamiliesStatistics.From([Result(today.AddDays(-2), true, 0, "1234")], today).CurrentStreak == 0, "A missed day ends the streak");
        return checks;
    }
}
