using FamilyHub.Client.Core;

internal static class SharedGameChecks
{
    public static int Run()
    {
        var checks = 0;
        void Check(bool value, string message) { if (!value) throw new Exception(message); checks++; }

        SharedGame[] games = [
            new("wordle", "crane", "alex"), new("sudoku", "hard." + new string('a', 32), "june-2"),
            new("shapes", "easy.0123456789abcdef", "alex"), new("topple", "hard.0123456789abcdef", "alex"), new("word-families", "fedcba9876543210", "alex")];
        foreach (var game in games)
        {
            var link = SharedGames.Link("http://family.local:8080/", game);
            Check(link.StartsWith("http://family.local:8080/api/play/" + game.Game + "/", StringComparison.Ordinal), "Web link: " + link);
            Check(SharedGames.Parse(link) == game, "The web link reads back: " + link);
            Check(SharedGames.Parse(SharedGames.AppLink(game)) == game, "The app link reads back: " + game);
            Check(!link.Contains(game.Puzzle.Split('.')[^1], StringComparison.Ordinal), "The link hides the puzzle: " + link);
        }
        Check(!SharedGames.Link("http://x", games[0]).Contains("crane", StringComparison.OrdinalIgnoreCase), "A Wordle link does not show its word");
        Check(SharedGames.Parse("familyhub://update-started") is null && SharedGames.Parse("familyhub://play/chess/abcd") is null, "Other links are ignored");
        Check(SharedGames.Parse("familyhub://play/wordle/" + SharedGames.Code(new("wordle", "CRANE", "alex"))) is null, "A bad word is refused");
        Check(SharedGames.Parse("familyhub://play/shapes/" + SharedGames.Code(games[0] with { Game = "shapes" })) is null, "A puzzle for another game is refused");
        Check(SharedGames.Parse("familyhub://play/wordle/%%%%") is null && SharedGames.Parse(null) is null, "Garbage is refused");
        var threw = false;
        try { SharedGames.Link("http://x", new("wordle", "toolong", "alex")); } catch (ArgumentException) { threw = true; }
        Check(threw, "An invalid puzzle cannot be shared");
        return checks;
    }
}
