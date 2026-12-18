using FamilyHub.Client.Core;

internal static class WordFamiliesChecks
{
    public static int Run()
    {
        var checks = 0;
        void Check(bool value, string message) { if (!value) throw new Exception(message); checks++; }

        // The bank: every level has groups, every group has at least four different words, and rule groups follow their own rule.
        var bank = WordFamilies.Bank;
        for (var level = 1; level <= 4; level++) Check(bank.Count(group => group.Level == level) >= 365, "Level " + level + " has a year of groups");
        var groups = bank.ToDictionary(group => (group.Level, group.Name));
        foreach (var group in bank)
        {
            Check(group.Words.Count >= 4 && group.Words.Distinct().Count() == group.Words.Count, group.Name + " has four different words");
            foreach (var word in group.Words) Check(WordFamilies.FitsOwnRule(group, word), group.Name + ": " + word + " breaks its own rule");
        }

        // Check the whole calendar, plus the generated puzzles on either side of it.
        var firstNewDay = new DateOnly(2026, 12, 19);
        var start = firstNewDay.AddDays(-6);
        var calendarNames = new HashSet<string>();
        var calendarAnswers = new HashSet<string>();
        var seen = new HashSet<string>();
        for (var day = 0; day < 400; day++)
        {
            var date = start.AddDays(day);
            var puzzle = WordFamilies.Daily(date);
            Check(puzzle.Groups.Select(group => group.Level).Order().SequenceEqual([1, 2, 3, 4]), "One group of each level on " + date);
            Check(puzzle.Deal.Count == 16 && puzzle.Deal.Distinct().Count() == 16, "Sixteen different words on " + date);
            var scheduled = date >= firstNewDay && date < firstNewDay.AddYears(1);
            if (scheduled)
            {
                // A fifth category from another date can also form a valid-looking quartet.
                foreach (var candidate in bank)
                {
                    var matching = puzzle.Deal.Where(word => WordFamilies.Blocks(candidate, word)).ToArray();
                    if (matching.Length < WordFamilies.Size) continue;
                    Check(matching.Length == WordFamilies.Size && puzzle.Groups.Any(group => matching.All(group.Words.Contains)),
                        $"Extra matches for {candidate.Name} on {date}: {string.Join(", ", matching)}");
                }
            }
            foreach (var family in puzzle.Groups)
            {
                if (scheduled)
                {
                    var source = groups[(family.Level, family.Name)];
                    Check(family.Words.SequenceEqual(source.Words), "All four authored words appear on " + date);
                    Check(calendarNames.Add(family.Name), "Repeated group on " + date + ": " + family.Name);
                    Check(calendarAnswers.Add(string.Join("|", family.Words.Order(StringComparer.Ordinal))), "Repeated answer on " + date);
                }
                var others = puzzle.Groups.Where(other => other != family).Select(other => groups[(other.Level, other.Name)]);
                foreach (var word in family.Words)
                    Check(others.All(other => !WordFamilies.Blocks(other, word)), $"{word} could also be {string.Join("/", others.Select(o => o.Name))} on {date}");
            }
            Check(WordFamilies.Daily(date).Deal.SequenceEqual(puzzle.Deal), "The daily puzzle is the same every time");
            seen.Add(string.Join(",", puzzle.Groups.Select(group => group.Name)));
        }
        Check(seen.Count >= 390, "Daily puzzles rarely repeat: " + seen.Count);
        Check(WordFamilies.Generate(WordFamilies.DailySeed(start)).Deal.SequenceEqual(WordFamilies.Daily(start).Deal), "A daily seed rebuilds its day");
        Check(!WordFamilies.Generate("free-one").Deal.SequenceEqual(WordFamilies.Generate("free-two").Deal), "Free play differs by seed");

        var firstBoard = WordFamilies.Daily(firstNewDay);
        Check(calendarNames.Count == 365 * 4, "One full year of different groups");
        Check(firstBoard.Groups.Select(group => group.Name).SequenceEqual(
            ["At a railway station", "Singing voices", "HIGH ___", "Start with a silent W"]), "The four groups for a date stay together");
        Check(WordFamilies.Daily(new(2026, 12, 24)).Deal.Contains("ZSERBÓ"), "Accented words on the scheduled board");
        Check(WordFamilies.Generate(firstBoard.Seed).Deal.SequenceEqual(firstBoard.Deal), "Reopening a dated board keeps its tile order");
        var extra = new HashSet<int>();
        for (int i = 0; i < 128; i++)
        {
            var puzzle = WordFamilies.Generate($"free-sample-{i}");
            Check(puzzle.Deal.Distinct().Count() == 16, "Free play deals sixteen different words");
            foreach (var group in puzzle.Groups)
            {
                var source = groups[(group.Level, group.Name)];
                if (calendarNames.Contains(group.Name)) extra.Add(group.Level);
                Check(puzzle.Deal.Count(word => WordFamilies.Blocks(source, word)) == 4, "A free-play group has no extra matches: " + group.Name);
            }
        }
        Check(extra.Count == 4, "Free play mixes in new groups of every level");

        // A shuffled game written by 3.2.0. Its seed selects different words from the expanded bank.
        var beforeUpdate = new WordFamiliesSave("0123456789abcdef", false, [2], ["INCH|LEAGUE|MILE|YARD", "CIRCLE|CONE|END|OVAL"], 1,
            ["MILE","YARD","INCH","LEAGUE","END","HEXAGON","WORM","SEARCH","OVAL","CONE","CHIPMUNK","SHOP","MAKER","PHARMACY","CIRCLE","ELEGANT"], 7654, false);
        var carried = WordFamiliesGame.Restore(beforeUpdate)!;
        Check(carried.FoundGroups.Single().Name == "Lengths" && carried.Mistakes == 1 && carried.ActiveMs == 7654 &&
            carried.Guesses.SequenceEqual(beforeUpdate.Guesses) && carried.Deal.SequenceEqual(beforeUpdate.Deal), "A pre-update game keeps its progress");
        Check(WordFamiliesGame.Restore(beforeUpdate with { Deal = Enumerable.Repeat("MILE", 16).ToArray() }) is null,
            "The original bank cannot revive an invalid game");
        var oldDaily = new WordFamiliesSave(firstBoard.Seed, true, [2], ["JAM|PASTE|SAP|TAR"], 0,
            ["PASTE","TAR","SAP","JAM","BATON","JELLY","CHEESECAKE","NON","DRUM","COWARD","CRATE","SCOWL","BROWNIE","CANDLE","YARD","TRIFLE"], 1234, false);
        Check(WordFamiliesGame.Restore(oldDaily)?.FoundGroups.Single().Name == "Sticky things", "A daily started before upgrading stays playable");
        Check(WordFamiliesGame.Restore(oldDaily with { Daily = false }) is null, "A daily seed cannot restore as free play");
        Check(WordFamiliesGame.Restore(oldDaily with { Deal = null! }) is null, "An incomplete saved board is ignored");
        Check(WordFamilies.Daily(firstNewDay.AddDays(-1)).Groups.Select(group => group.Name)
            .SequenceEqual(["Flowers", "Things you crack", "___DOG", "Animal anagrams"]), "Past daily seeds keep the original bank");

        // Rules: hidden words, anagrams, palindromes and vowels.
        var hidden = new WordGroup(4, "Hidden", ["CARPET"], "contains=CAT,DOG");
        Check(WordFamilies.Blocks(hidden, "SCATTER") && !WordFamilies.Blocks(hidden, "HORSE"), "contains rule");
        Check(WordFamilies.Blocks(new WordGroup(4, "A", [], "anagram=PEAR"), "REAP"), "anagram rule");
        Check(WordFamilies.Blocks(new WordGroup(4, "S", [], "starts=WR,KN"), "KNOW"), "prefix rule");
        Check(WordFamilies.Blocks(new WordGroup(4, "E", [], "ends=ORE,EAR"), "SORE"), "suffix rule");
        Check(!WordFamilies.Blocks(new WordGroup(4, "L", [], "letters=ABC"), "CAGE"), "limited alphabet rule");
        var change = new WordGroup(4, "C", [], "change=BUD");
        Check(WordFamilies.Blocks(change, "BED") && !WordFamilies.Blocks(change, "BUD") &&
            !WordFamilies.Blocks(change, "BEE"), "exactly one letter changes");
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

        // Beside a finished board: this game against the player's own other games.
        var history = new List<WordFamiliesResult> {
            Result(today.AddDays(-1), true, 2, "1234") with { ActiveMs = 95000 }, Result(today.AddDays(-2), true, 1, "1234") with { ActiveMs = 40000 },
            Result(today.AddDays(-3), true, 0, "1234") with { ActiveMs = 150000 }, Result(today.AddDays(-4), false, 4, "12") };
        var now = Result(today, true, 1, "4123") with { ActiveMs = 70000 };
        var compared = WordFamiliesComparison.From([.. history, now, now], now);
        Check(compared.Others == 4 && compared.FasterThan == 67 && compared.FewerThan == 50, "Beats: " + compared);
        Check(compared.Times.Sum(bar => bar.Games) == 4 && compared.Times.Count(bar => bar.Yours) == 1 && compared.Times.Count <= 10, "Time bars: " + string.Join(",", compared.Times));
        Check(compared.Times.Single(bar => bar.Yours) is { From: <= 70000, To: > 70000 }, "Your time sits in its bar");
        Check(compared.Mistakes.Select(bar => bar.Games).SequenceEqual([1, 2, 1, 0, 1]) && compared.Mistakes[1].Yours, "Mistake bars");
        Check(compared.AverageMs == (95000 + 40000 + 150000 + 70000) / 4 && Math.Abs(compared.AverageMistakes - 1.6) < 0.001, "Averages");
        var opening = WordFamiliesComparison.From([now], now);
        Check(opening.Others == 0 && opening.FasterThan is null && opening.FewerThan is null && opening.Times.Single().Yours, "A first game has nothing to beat");
        var lost = WordFamiliesComparison.From([.. history, now], history[3]);
        Check(lost.YourMs is null && lost.FasterThan is null && lost.Times.All(bar => !bar.Yours) && lost.Mistakes[4].Yours, "A lost game has no time to compare");
        return checks;
    }
}
