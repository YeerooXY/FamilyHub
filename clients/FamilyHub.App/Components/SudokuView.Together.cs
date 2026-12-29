using System.Text.Json;
using FamilyHub.App.Services;
using FamilyHub.Client.Core;
using Microsoft.AspNetCore.Components;
using Microsoft.JSInterop;

namespace FamilyHub.App.Components;

// Sudoku together (owner's pick C, 29 Dec 2026): up to four people fill one board, and every number colours its square in the colour of
// whoever wrote it. The server keeps the board; it is also kept here, so the screen opens on it at once. It counts for no best time.
public partial class SudokuView
{
    static readonly TimeSpan TogetherSoon = TimeSpan.FromMilliseconds(600), TogetherAlone = TimeSpan.FromSeconds(2);
    private const int MovesAtOnce = 400, FailuresShown = 3;
    private SudokuTogether? together;
    private CancellationTokenSource? following;
    private readonly SemaphoreSlim written = new(0);
    private SudokuTogetherDialog? togetherDialog;
    private bool togetherOpen, showTogether, togetherCut;
    private string togetherNews = "";
    private (string Level, string[] People)? again;

    private string TogetherKey => $"sudoku-{Session.User}-together";

    // The board that was open when the app was closed. A finished one is not kept.
    private bool RestoreTogether()
    {
        try
        {
            if (JsonSerializer.Deserialize<TogetherSnapshot>(Preferences.Default.Get(TogetherKey, "null")) is not { Sound: true, Solved: false } kept) return false;
            Seat(kept);
            return true;
        }
        catch (JsonException) { return false; }
    }

    private void KeepTogether()
    {
        if (together is { Solved: false } board)
            Preferences.Default.Set(TogetherKey, JsonSerializer.Serialize(board.Snapshot with { Values = new(board.Values), By = new(board.By), Notes = board.Notes }));
        else Preferences.Default.Remove(TogetherKey);
    }

    private void Seat(TogetherSnapshot snapshot)
    {
        LeaveTogether();
        together = new(snapshot, Session.User);
        (puzzle, daily, solved, celebrate, noteMode, before, activeMs) = (together.Puzzle, false, together.Solved, false, false, null, 0);
        play = new();
        checkpoints = [];
        undo.Clear();
        LayTogether();
        selected = FirstEmpty();
        KeepTogether();
    }

    private void LayTogether()
    {
        (values, notes) = (together!.Values, together.Notes);
        conflicts = Sudoku.Conflicts(values);
    }

    // Another puzzle takes the screen; the shared one waits in Play together.
    private void LeaveTogether()
    {
        following?.Cancel();
        following = null;
        if (together is null) return;
        together = null;
        togetherCut = false;
        togetherNews = "";
        Preferences.Default.Remove(TogetherKey);
    }

    private void FollowTogether()
    {
        if (together is not { Solved: false } board || following is not null) return;
        following = CancellationTokenSource.CreateLinkedTokenSource(lifetime.Token);
        _ = FollowAsync(board, following.Token);
    }

    private bool OthersHere => together?.Snapshot.Players.Where((player, at) => at != together.Me).Any(player => player.Here) == true;

    // One question at a time: the moves that wait, or how the board stands. A refused move is asked again, which changes nothing twice.
    private async Task FollowAsync(SudokuTogether board, CancellationToken token)
    {
        var failures = 0;
        while (!token.IsCancellationRequested && !board.Solved)
        {
            if (Session is { UiActive: true, Api: { } api } && playClock.Visible)
            {
                var sending = board.Waiting.Take(MovesAtOnce).ToArray();
                try
                {
                    using var timeout = CancellationTokenSource.CreateLinkedTokenSource(token);
                    timeout.CancelAfter(RequestTimeout);
                    var snapshot = sending.Length > 0 ? await api.WriteTogetherAsync(board.Snapshot.Id, selected, sending, timeout.Token)
                        : await api.SeeTogetherAsync(board.Snapshot.Id, selected, timeout.Token);
                    if (token.IsCancellationRequested) return;
                    failures = 0;
                    ReceiveTogether(board, snapshot, sending.Length);
                }
                catch (FamilyHubApiException error) when (error.StatusCode == 404)
                {
                    if (!token.IsCancellationRequested) await TogetherGone();
                    return;
                }
                catch (Exception error) when (error is HttpRequestException or OperationCanceledException or FamilyHubApiException or IOException or JsonException or ObjectDisposedException)
                {
                    if (token.IsCancellationRequested) return;
                    if (++failures == FailuresShown) { togetherCut = true; StateHasChanged(); }
                }
            }
            try { if (board.Waiting.Count == 0 || failures > 0) await written.WaitAsync(OthersHere ? TogetherSoon : TogetherAlone, token); }
            catch (OperationCanceledException) { return; }
        }
    }

    private void ReceiveTogether(SudokuTogether board, TogetherSnapshot snapshot, int sent)
    {
        var earlier = board.Snapshot;
        var fresh = board.Receive(snapshot, sent);
        var changed = togetherCut || earlier.Revision != board.Snapshot.Revision || !earlier.Players.SequenceEqual(board.Snapshot.Players);
        togetherCut = false;
        if (!changed) return;
        LayTogether();
        togetherNews = string.Join(". ", board.Snapshot.Players.Where((player, at) => at != board.Me && player.State == "joined" && earlier.Players[at].State != "joined")
            .Select(player => L["{0} is playing with you", TogetherName(player.Id)].Value)
            .Concat(fresh.Take(3).Select(cell => CellLabel(cell, cell / 9, cell % 9, false))));
        KeepTogether();
        if (board.Solved) TogetherSolved(fresh.Count > 0 ? fresh[^1] : selected);
        else if (fresh.Count > 0) Sound("note");
        StateHasChanged();
    }

    private void TogetherSolved(int last)
    {
        Pause();
        solved = celebrate = true;
        focusGrid = !newOpen && !togetherOpen && !statsOpen;
        noteMode = false;
        lastCell = last;
        Sound("sudokubest", 140);
        announcement = L["Solved together in {0}.", Time(together!.Snapshot.Ms)].Value;
        _ = SettleAsync(puzzle.Seed);
    }

    private async Task TogetherGone()
    {
        StartDaily();
        await Started();
        announcement = L["That shared puzzle is no longer there. Here is today's."].Value;
        StateHasChanged();
    }

    private string TogetherName(string id) => Session.Profiles.FirstOrDefault(profile => profile.Id == id)?.Name ?? L["Someone"].Value;
    private string TogetherNames(SudokuTogether board) => string.Join(", ", board.Snapshot.Players.Where((player, at) => at != board.Me && player.State != "left").Select(player => TogetherName(player.Id)));

    private void WriteTogether(IEnumerable<Move> moves)
    {
        together!.Write(moves.Select(move => (move.Cell, move.Value, move.Notes)));
        SentTogether();
    }

    private void SentTogether()
    {
        LayTogether();
        if (together!.Waiting.Count > 0 && written.CurrentCount == 0) written.Release();
    }

    private bool TogetherUndo()
    {
        if (solved || together!.Undo() is not { } cell) return false;
        selected = cell;
        SentTogether();
        return true;
    }

    // The colours of a square: whose number it holds, and who is there.
    private static (string Class, string Style) Seat(int? writer, int? visitor) =>
        ((writer is null ? "" : "st-by ") + (visitor is null ? "" : "st-there"),
        (writer is { } by ? $";--by:var(--fh-player-{by})" : "") + (visitor is { } there ? $";--there:var(--fh-player-{there})" : ""));

    // Who else is at a square, as places in the list of players.
    private int? AtSquare(int cell)
    {
        if (together is not { Solved: false } board) return null;
        for (var at = 0; at < board.Snapshot.Players.Count; at++)
            if (at != board.Me && board.Snapshot.Players[at] is { Here: true } player && player.At == cell) return at;
        return null;
    }

    private async Task OpenTogether(bool sameAgain = false)
    {
        Save();
        again = sameAgain && together is { } board
            ? (board.Snapshot.Level, [.. board.Snapshot.Players.Where((player, at) => at != board.Me && player.State != "left").Select(player => player.Id)]) : null;
        // The list usually answers at once; opened with it, nothing in the window moves later.
        await Task.WhenAny(togetherDialog!.LoadAsync(again), Task.Delay(700));
        if (disposed) return;
        togetherOpen = showTogether = true;
    }

    private async Task<bool> StartTogether(string level, IReadOnlyList<string> guests)
    {
        if (Session.Api is not { } api) return false;
        var made = await Task.Run(() => Sudoku.Generate(Guid.NewGuid().ToString("N"), Enum.Parse<SudokuLevel>(level)));
        return await EnterTogether(token => api.StartTogetherAsync(made, guests, token), started: true) is null;
    }

    private Task<string?> JoinTogether(string id) => Session.Api is { } api ? EnterTogether(token => api.JoinTogetherAsync(id, token), started: false)
        : Task.FromResult<string?>(L["Can't reach the server. Try again in a moment."].Value);

    // Null when the board is on the screen, otherwise what went wrong.
    private async Task<string?> EnterTogether(Func<CancellationToken, Task<TogetherSnapshot>> ask, bool started)
    {
        try
        {
            using var timeout = CancellationTokenSource.CreateLinkedTokenSource(lifetime.Token);
            timeout.CancelAfter(RequestTimeout);
            var snapshot = await ask(timeout.Token);
            if (disposed) return null;
            Pause(); Save();
            Seat(snapshot);
        }
        catch (FamilyHubApiException error) when (error.StatusCode == 404) { return L["That shared puzzle is no longer there."].Value; }
        catch (Exception error) when (error is HttpRequestException or OperationCanceledException or FamilyHubApiException or IOException or JsonException or InvalidDataException)
        { return L["Can't reach the server. Try again in a moment."].Value; }
        FollowTogether();
        await Started();
        announcement = started ? L["The invitation is sent. You can start already."].Value : L["You play with {0}", TogetherNames(together!)].Value;
        StateHasChanged();
        return null;
    }

    // The message about an invitation was answered: its board opens here.
    private async Task TakeInviteAsync()
    {
        if (disposed || module is null || GameLinks.TakeTogether(Session.User) is not { } id) return;
        if (await JoinTogether(id) is not { } problem) return;
        announcement = problem;
        StateHasChanged();
    }
}
