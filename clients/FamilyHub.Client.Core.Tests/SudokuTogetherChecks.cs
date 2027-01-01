using FamilyHub.Client.Core;

internal static class SudokuTogetherChecks
{
    public static int Run()
    {
        var checks = 0;
        void Check(bool value, string message) { if (!value) throw new Exception("Sudoku together: " + message); checks++; }

        const string solution = "581724936927836145463159287674512893312698754859473621736285419198347562245961378";
        var givens = string.Concat(solution.Select((value, at) => at % 3 == 0 ? '0' : value));
        TogetherSnapshot Server(int revision, string? values = null, string? by = null, bool solved = false) => new("board", "Medium", new('a', 32), givens, solution,
            values ?? givens, by ?? new string('.', 81), new int[81], revision, 0, solved, [new("alex", "joined", true, 4), new("june", "joined", true, 8), new("kit", "invited", false, -1)]);
        static string With(string text, int at, char value) => text[..at] + value + text[(at + 1)..];
        var none = new string('.', 81);

        var june = new SudokuTogether(Server(1), "june");
        Check(june.Me == 1 && june.Puzzle.Level == SudokuLevel.Medium && !june.CanUndo, "a player finds their place");

        // A number stands at once, and the ones of the others come in around it.
        june.Write([(0, '5', 0), (1, '9', 0)]);
        Check(june.Values[0] == '5' && june.Writer(0) == 1 && june.Values[1] == givens[1] && june.Waiting.Count == 1, "a number stands at once, a given stays");
        var fresh = june.Receive(Server(2, With(givens, 3, '7'), With(none, 3, '0')));
        Check(fresh.SequenceEqual([3]) && june.Values[3] == '7' && june.Writer(3) == 0 && june.Values[0] == '5', "a number of the other comes in, the own one stays");
        var both = With(With(givens, 3, '7'), 0, '5');
        Check(june.Receive(Server(3, both, With(With(none, 3, '0'), 0, '1')), 1).Count == 0 && june.Waiting.Count == 0 && june.Count(0) == 1 && june.Count(1) == 1, "the server has it now");
        june.Receive(Server(2));
        Check(june.Values[0] == '5' && june.Snapshot.Revision == 3, "a late answer changes nothing");

        // Undo gives a number back to its writer, and leaves alone what somebody wrote since.
        june.Write([(3, '2', 0)]);
        Check(june.Writer(3) == 1, "the last number counts");
        Check(june.Undo() == 3 && june.Values[3] == '7' && june.Writer(3) == 0 && june.Waiting[^1].By == 0, "undo gives the number back");
        var sent = june.Waiting.Count;
        june.Receive(Server(5, With(both, 0, '8'), With(With(none, 3, '0'), 0, '0')), sent);
        Check(june.Undo() is null && june.Values[0] == '8' && !june.CanUndo, "what somebody wrote since stays");

        // The checkpoint takes back the own numbers only.
        june.Write([(6, '9', 0)]);
        june.ToggleCheckpoint();
        Check(june.HasCheckpoint && june.AtCheckpoint, "a checkpoint is set");
        june.Write([(9, '9', 0)]);
        june.Write([(12, '0', 1 << 8)]);
        Check(!june.AtCheckpoint && june.Notes[12] == 256, "notes are written");
        Check(june.GoBack() == 9 && june.Values[9] == '0' && june.Notes[12] == 0 && june.Values[6] == '9' && june.Values[0] == '8' && june.AtCheckpoint, "back to the checkpoint");
        june.Write([(15, '1', Sudoku.Unsure)]);
        Check(june.Values[15] == '1' && june.Notes[15] == Sudoku.Unsure && june.Waiting[^1].Notes == Sudoku.Unsure, "a number nobody is sure of yet is marked");
        june.Write([(15, '1', 0)]);
        Check(june.Notes[15] == 0 && june.Undo() == 15 && june.Notes[15] == Sudoku.Unsure && june.Undo() == 15 && june.Values[15] == '0', "being sure is a step of its own");
        june.Undo();
        Check(!june.HasCheckpoint && june.Values[6] == '0', "undo past the checkpoint takes it away");
        june.ToggleCheckpoint(); june.ToggleCheckpoint();
        Check(!june.HasCheckpoint && june.GoBack() is null, "a checkpoint is taken away again");

        june.Receive(Server(9, solution, With(none, 0, '1'), true), june.Waiting.Count);
        june.Write([(0, '1', 0)]);
        Check(june.Solved && june.Values[0] == '5' && june.Undo() is null, "a finished board stays as it is");
        return checks;
    }
}
