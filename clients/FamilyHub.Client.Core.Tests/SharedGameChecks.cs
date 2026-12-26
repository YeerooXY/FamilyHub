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

        // A daily board in progress at midnight stays for one more day.
        var today = new DateOnly(2026, 12, 27);
        Check(DailyBoard.Stays("daily-2026-12-26-hard", true, today) && DailyBoard.Stays("daily-2026-12-26", true, today), "A started board stays after midnight");
        Check(!DailyBoard.Stays("daily-2026-12-26-hard", false, today), "An untouched board moves on");
        Check(!DailyBoard.Stays("daily-2026-12-25-hard", true, today), "A board gives way after one more day");
        Check(!DailyBoard.Stays("0123456789abcdef", true, today), "Free play has no day");

        // The family inbox reply reads into puzzles that open like a link.
        var inbox = System.Text.Json.JsonSerializer.Deserialize<PuzzleInbox>(
            """{"puzzles":[{"id":"0123456789abcdef0123456789abcdef","game":"shapes","puzzle":"hard.8eea242361d448a1","from":"alex","name":"Alex"}]}""",
            FamilyHubApi.JsonOptions)!;
        Check(inbox.Puzzles is [{ Name: "Alex" } sent] && SharedGames.Valid(sent.Shared) && sent.Shared == new SharedGame("shapes", "hard.8eea242361d448a1", "alex"),
            "An inbox puzzle reads back as a shared game");

        // Play time: counts only while visible and active, adds to the saved time, and a second Resume keeps the first start.
        var clock = new PuzzleClock();
        clock.Resume(appActive: true, solved: false, now: 1000);
        Check(!clock.Running, "A hidden screen does not count time");
        clock.Visible = true;
        clock.Resume(appActive: false, solved: false, now: 1000);
        Check(!clock.Running, "An inactive app does not count time");
        clock.Resume(appActive: true, solved: true, now: 1000);
        Check(!clock.Running, "A solved board does not count time");
        clock.Resume(appActive: true, solved: false, now: 1000);
        clock.Resume(appActive: true, solved: false, now: 5000);
        Check(clock.Elapsed(60_000, 11_000) == 70_000, "Elapsed time adds to the saved time from the first Resume");
        Check(clock.Pause(60_000, 11_000) == 70_000 && !clock.Running && clock.Elapsed(70_000, 99_000) == 70_000, "Pause keeps the time and stops the clock");

        // The owner's Shapes board (21 Dec 2026): a save keeps its time and placed pieces through the device store and back.
        var board = new ShapesGame(Shapes.Generate("8eea242361d448a1", ShapesLevel.Hard), false) { ActiveMs = 7_200_000 };
        var placed = Enumerable.Range(0, board.Puzzle.Rows * board.Puzzle.Columns).Select(cell => new Square(cell / board.Puzzle.Columns, cell % board.Puzzle.Columns))
            .Any(at => !board.Puzzle.Blocked.Contains(at) && board.Place(0, at.Row, at.Column, 743_063));
        var stored = System.Text.Json.JsonSerializer.Serialize(board.Save());
        var back = ShapesGame.Restore(System.Text.Json.JsonSerializer.Deserialize<ShapesSave>(stored)!);
        Check(placed && back is { ActiveMs: 7_200_000, PlacedCount: 1 } && back.Steps[0].Ms == 743_063, "A saved Shapes board keeps its time and pieces");
        return checks;
    }
}
