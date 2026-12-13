using FamilyHub.Client.Core;

internal static class WordleKeyChecks
{
    public static int Run()
    {
        var checks = 0;
        void Check(bool value, string message) { if (!value) throw new Exception(message); checks++; }

        // A fresh guess: every key turns with its tile, 300 ms apart.
        var plan = WordleKeyTurns.Plan(new Dictionary<char, string>(), "crane", ["absent", "present", "correct", "absent", "absent"]);
        Check(plan.Count == 5 && plan['C'] == new WordleKeyTurn("", null, 0, null) && plan['E'].FirstMs == 1200, "Keys turn with their tiles");

        // A repeated letter that goes grey then green turns twice, and the gap shows grey.
        plan = WordleKeyTurns.Plan(new Dictionary<char, string>(), "eerie", ["absent", "correct", "absent", "absent", "absent"]);
        Check(plan['E'] == new WordleKeyTurn("", "absent", 0, 300), "Grey then green turns the key twice: " + plan['E']);

        // Yellow then green turns twice; green then grey turns once and stays green.
        plan = WordleKeyTurns.Plan(new Dictionary<char, string>(), "speed", ["absent", "absent", "present", "correct", "absent"]);
        Check(plan['E'] == new WordleKeyTurn("", "present", 600, 900), "Yellow then green: " + plan['E']);
        plan = WordleKeyTurns.Plan(new Dictionary<char, string>(), "geese", ["correct", "correct", "absent", "absent", "absent"]);
        Check(plan['E'] == new WordleKeyTurn("", null, 300, null), "Green then grey keeps green: " + plan['E']);

        // Keys already known only turn when a tile ranks higher; lower or equal tiles leave them still.
        var known = new Dictionary<char, string> { ['S'] = "correct", ['P'] = "present", ['A'] = "absent" };
        plan = WordleKeyTurns.Plan(known, "spade", ["absent", "correct", "absent", "absent", "absent"]);
        Check(!plan.ContainsKey('S') && !plan.ContainsKey('A') && plan['P'] == new WordleKeyTurn("present", null, 300, null), "Known keys never downgrade");

        // Three of one letter: the first and last turn are kept.
        plan = WordleKeyTurns.Plan(new Dictionary<char, string>(), "eeexx", ["absent", "present", "correct", "absent", "absent"]);
        Check(plan['E'] == new WordleKeyTurn("", "present", 0, 600), "Three upgrades keep the first and the last: " + plan['E']);
        return checks;
    }
}
