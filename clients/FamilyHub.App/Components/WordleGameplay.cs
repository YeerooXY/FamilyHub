using System.Globalization;
using System.Text.Json;
using FamilyHub.Client.Core;
using Microsoft.AspNetCore.Components;
using Microsoft.JSInterop;
using static FamilyHub.App.Components.WordleModels;

namespace FamilyHub.App.Components;

public partial class DailyWordle
{
    private readonly CancellationTokenSource lifetime = new();
    private readonly Dictionary<char, string> keyboard = new();
    private IJSObjectReference? module;
    private DotNetObjectReference<DailyWordle>? keyboardReference;
    private ElementReference surface, boardFocus, explanationDialog;
    private Puzzle? puzzle;
    private bool loading, loadAttempted, submitting, shake, focusBoard, focusResult, refreshAfterSubmit, disposed, explanationReady;
    private string draft = "", announcement = "";
    private string? message, scheduledReset, statsRequestedKey;
    private int revealRow = -1;

    // The tiles flip one after another, and each key turns with the tile that reveals it (owner, 13 Dec 2026), so no key
    // gives a letter away before its tile. A repeated letter can turn its key twice (grey then green); the word's picture
    // waits until the last tile, so nothing steals the moment.
    private Dictionary<char, WordleKeyTurn>? keyTurns;
    private int keyTurnRound;
    private long keyboardReleaseAt, explanationNotBefore;
    private const int RevealPadding = 450;

    private bool Finished => puzzle?.Status is "won" or "lost";
    private bool CanFetchExplanation() => liveVisible && Session.UiActive;
    private string KeysDisabled => puzzle?.Status != "playing" || submitting ? "true" : "false";
    private int KeyTabIndex => puzzle?.Status == "playing" ? 0 : -1;
    private string DayLabel => puzzle is { } loaded ? FormatDay(Language, loaded.Date) : L["Daily puzzle"].Value;

    private string KeyLabel(string key, string mark) => WordleModels.KeyLabel(L, key, mark);

    // A turning key runs the tile's flip: the old colour folds away and the new one unfolds. Each round alternates the
    // animation names, so a key that turns again in the next guess starts a fresh animation.
    private string KeyTurnClass(WordleKeyTurn? turn) => turn is null ? "" : $"dw-turn dw-turn-{keyTurnRound % 2}{(turn.SecondMs is null ? "" : " dw-turn-twice")}";
    private static string? KeyTurnStyle(WordleKeyTurn? turn) => turn is null ? null
        : $"--dw-key-from:var(--dw-key-{(turn.From.Length == 0 ? "none" : turn.From)});--dw-key-at:{turn.FirstMs}ms"
          + (turn.SecondMs is { } second ? $";--dw-key-mid:var(--dw-key-{turn.Mid});--dw-key-again:{second}ms" : "");
    private string MarkLabel(string mark) => WordleModels.MarkLabel(L, mark);
    private string RowLabel(int row, string letters, Guess? guess) => WordleModels.RowLabel(L, row, letters, guess);

    private void HoldReveal(Dictionary<char, string> keysBefore, string status)
    {
        var now = Environment.TickCount64;
        // The flip ends at RevealMilliseconds; a win adds the bounce, which ends a little later.
        var settled = now + RevealMilliseconds + (status == "won" ? 800 : RevealPadding);
        var release = now + RevealMilliseconds + RevealPadding;
        keyTurns = puzzle?.Guesses.LastOrDefault() is { } guess
            ? WordleKeyTurns.Plan(keysBefore, guess.Word, Enumerable.Range(0, guess.Word.Length).Select(column => GuessMark(guess, column)).ToArray())
            : null;
        keyTurnRound++;
        // Under the reel the tiles turn unseen, so they stay quiet too.
        if (!covered) _ = RevealSounds(status);
        keyboardReleaseAt = release;
        if (status != "playing") explanationNotBefore = settled;
        _ = ReleaseKeyboard(release);
    }

    private async Task ReleaseKeyboard(long release)
    {
        await Task.Delay((int)Math.Max(0, release - Environment.TickCount64));
        if (disposed || keyboardReleaseAt != release) return;
        keyTurns = null;
        await InvokeAsync(StateHasChanged);
    }

    // The popup opens once for each profile and day, right after the puzzle ends; the button below the board reopens it.
    private async Task ExplanationReady(bool ready)
    {
        if (disposed || !ready || puzzle?.Date is not { } day) return;
        explanationReady = true;
        StateHasChanged();
        if (practice)
        {
            // A free-play word shows its meaning once the badges have settled, every time it ends.
            if (!Finished) return;
            for (var polls = 0; polls < 50 && !disposed && !GradesShown; polls++) await Task.Delay(200);
            if (!disposed && practice && Finished && GradesShown && await DialogsClosed() && practice && Finished) await OpenExplanation();
            return;
        }
        if (module is null || !CanFetchExplanation()) return;
        var seenKey = $"dw-explained-{Session.User}-{day}";
        try
        {
            if (await JS.InvokeAsync<string?>("localStorage.getItem", seenKey) is not null) return;
            await JS.InvokeVoidAsync("localStorage.setItem", seenKey, "1");
        }
        catch (Exception error) when (error is JSException or JSDisconnectedException or InvalidOperationException) { }
        var wait = explanationNotBefore - Environment.TickCount64;
        if (wait > 0) await Task.Delay((int)wait);
        if (await DialogsClosed()) await OpenExplanation();
    }

    // Another dialog (the player's own results, the lost-word roulette) may be open or about to open: the popup waits for it,
    // and stays shut if it is still open after 20 seconds, so two dialogs never stack. The button below the board opens it.
    private async Task<bool> DialogsClosed()
    {
        for (var attempt = 0; attempt < 40 && !disposed && module is not null; attempt++)
        {
            try
            {
                if (rouletteDue == 0 && !showRoulette && !rouletteOpen && !await module.InvokeAsync<bool>("dialogOpen")) return true;
            }
            catch (Exception error) when (error is JSException or JSDisconnectedException or InvalidOperationException) { return false; }
            await Task.Delay(500);
        }
        return false;
    }

    private async Task OpenExplanation()
    {
        if (disposed || module is null) return;
        try { await module.InvokeVoidAsync("open", explanationDialog, "dw-explanation-open"); }
        catch (Exception error) when (error is JSException or JSDisconnectedException or InvalidOperationException) { }
    }

    protected override async Task OnInitializedAsync()
    {
        Session.UiActiveChanged += WordleVisibilityChanged;
        WatchShared();
        await Reload();
        await TakeSharedAsync();
    }

    protected override async Task OnAfterRenderAsync(bool firstRender)
    {
        if (firstRender)
        {
            keyboardReference = DotNetObjectReference.Create(this);
            module = await JS.InvokeAsync<IJSObjectReference>("import", "./daily-wordle.js");
            if (disposed) { await module.DisposeAsync(); return; }
            await module.InvokeVoidAsync("bind", surface, keyboardReference);
            if (earlyTap is { } tap) { earlyTap = null; await tap(); }
        }
        // A redraw while the script still loads has nothing to call yet; the first render goes on with what is due.
        if (module is null) return;
        if (Finished && puzzle is { } finished && resultRevealUntil != 0 &&
            (finished.Status == "won" || finished.Review is not null))
        {
            var remaining = Math.Max(0, resultRevealUntil - Environment.TickCount64);
            resultRevealUntil = 0;
            // A loss shows the roulette instead; its "See your board" button opens this review.
            if (finished.Status == "won")
                _ = ShowReviewAfterReveal(finished.Date, remaining, true);
        }
        if (Finished) _ = ShowGradesAfterAnimation();
        if (rouletteDue != 0) _ = ShowRouletteAfterReveal();
        await OpenRouletteDialog();
        if (focusBoard) { focusBoard = false; await module!.InvokeVoidAsync("restoreBoard", surface); }
        if (focusResult && Finished) { focusResult = false; await boardFocus.FocusAsync(preventScroll: true); }
        if (familyFocus is { } target)
        {
            familyFocus = null;
            await module!.InvokeVoidAsync("restoreFamilyFocus", surface, target);
        }
        if (showResults)
        {
            showResults = false;
            await module!.InvokeVoidAsync("open", resultsDialog, "dw-results-open");
            if (results is not null) await results.FocusAsync();
        }
        await ShowPracticeStatsDialog();
        await ShowNewPuzzleDialog();
        await ShowGuessedWordsDialog();
        if (showPreview)
        {
            showPreview = false;
            await module!.InvokeVoidAsync("keepBackspace", previewDialog);
            await module!.InvokeVoidAsync("open", previewDialog, "dw-preview-open");
            if (preview is not null) await preview.FocusAsync();
        }
        if (showMemberBoard && familyDialogs is not null)
        {
            showMemberBoard = false;
            await module!.InvokeVoidAsync("open", familyDialogs.MemberDialog, memberOpenerId);
        }
        if (showRecap && familyDialogs is not null)
        {
            showRecap = false;
            var opening = recap;
            if (await module!.InvokeAsync<bool>("openRecap", surface, familyDialogs.RecapDialog) && !disposed && recap == opening)
            {
                recapOpen = true;
                StateHasChanged();
            }
        }
        if (module is not null && scheduledReset != puzzle?.NextReset)
        {
            scheduledReset = puzzle?.NextReset;
            await module.InvokeVoidAsync("updateReset", surface, scheduledReset);
        }
        if (puzzle is { } current && !practice && !loadingStats && statsRequestedKey != current.Date + current.Status &&
            (!Finished || current.LocalSolution is null || confirmed >= current.Guesses.Length))
        {
            statsRequestedKey = current.Date + current.Status;
            await LoadStats();
        }
    }

    private async Task Reload()
    {
        if (loading) return;
        loading = true; message = null;
        try
        {
            Puzzle loaded;
            try { await SendWaitingGuesses(); loaded = await RequestPuzzle(HttpMethod.Get, TodayRequest); }
            catch (FamilyHubApiException error) when (error.StatusCode == 401)
            {
                // The server forgot this device's sign-in (opened offline, VPN switched on later): sign in again once.
                if (!await Session.RestoreConnectionAsync(force: true)) throw;
                await SendWaitingGuesses();
                loaded = await RequestPuzzle(HttpMethod.Get, TodayRequest);
            }
            if (disposed) return;
            RestoreLocalProgress(loaded);
            _ = SyncGuesses();
            if (guessedWords is null) _ = LoadGuessedWords();
        }
        catch (Exception error) when (IsRequestError(error))
        {
            Session.Report("wordle", "puzzle_load_failed", error);
            if (!disposed && puzzle is not null) message = "The puzzle could not update.";
        }
        finally { loading = false; loadAttempted = true; }
    }

    private Task<T> Request<T>(HttpMethod method, string endpoint, object? body = null)
    {
        var api = Session.Api ?? throw new InvalidOperationException("Connect to the family server.");
        return RequestWithTimeout<T>(api, method, endpoint, body);
    }

    private async Task<T> RequestWithTimeout<T>(FamilyHubApi api, HttpMethod method, string endpoint, object? body)
    {
        using var timeout = CancellationTokenSource.CreateLinkedTokenSource(lifetime.Token);
        timeout.CancelAfter(TimeSpan.FromSeconds(10));
        return await api.RequestJsonAsync<T>(method, "/api/wordle/" + endpoint, body, timeout.Token, background: true);
    }

    private async Task<Puzzle> RequestPuzzle(HttpMethod method, string endpoint, object? body = null)
    {
        var value = await Request<Puzzle>(method, endpoint, body);
        if (value is null || !DateOnly.TryParseExact(value.Date, "yyyy-MM-dd", CultureInfo.InvariantCulture, DateTimeStyles.None, out _)
            || value.Status is not ("playing" or "won" or "lost") || value.Guesses is not { Length: <= 6 } guesses
            || (value.Status == "playing" && guesses.Length == 6) || (value.Status == "won" && guesses.Length == 0)
            || (value.Status == "lost" && !IsPuzzleWord(value.Answer))
            || guesses.Any(guess => !ValidGuess(guess)))
            throw new JsonException("Invalid daily puzzle response.");
        return value;
    }

    private void LoadPuzzle(Puzzle value)
    {
        if (puzzle?.Date != value.Date)
        {
            stats = null; statsError = false; resultRevealUntil = 0;
            keyTurns = null; keyboardReleaseAt = 0; explanationNotBefore = 0;
            recap = null; showRecap = false; recapOpen = false; familyRevealed = false; explanationReady = false;
            familyBoards = []; lastFamilySnapshot = null;
        }
        if (value.Family is { } boards) ApplyFamily(boards, value.FamilyRevealed);
        puzzle = value with { Family = null, FamilyRevealed = false };
        keyboard.Clear();
        foreach (var row in value.Guesses)
        {
            for (var column = 0; column < row.Word.Length; column++)
            {
                var letter = char.ToUpperInvariant(row.Word[column]);
                var mark = GuessMark(row, column);
                if (Array.IndexOf(Marks, mark) > Array.IndexOf(Marks, keyboard.GetValueOrDefault(letter) ?? ""))
                    keyboard[letter] = mark;
            }
        }
    }

    [JSInvokable]
    public Task TypeKey(string key) => InvokeAsync(async () =>
    {
        var action = Press(key);
        StateHasChanged();
        await action;
        if (!disposed) StateHasChanged();
    });

    [JSInvokable]
    public Task RefreshToday() => InvokeAsync(async () =>
    {
        if (disposed || loading) return;
        // A free-play word stays until it is finished; a new day only changes the daily word waiting behind it.
        if (practice && !DayOver) return;
        if (practice && !Finished) { await RefreshWaitingDaily(); return; }
        // The guesses made just before midnight reach the server first, so it knows the word is still being played.
        await SyncGuesses();
        if (disposed || loading || syncing) return;
        practice = false; dailySnapshot = null;
        if (submitting) { refreshAfterSubmit = true; return; }
        if (await ReloadAfterConflict(quiet: true)) StateHasChanged();
    });

    private bool openerTyping;

    // Types the family's word for the day letter by letter, then submits it as the first guess.
    private async Task PlayOpener()
    {
        if (openerTyping || submitting || practice || puzzle is not { Status: "playing", Guesses.Length: 0, Opener: { Length: 5 } word }) return;
        openerTyping = true;
        draft = "";
        try
        {
            await Task.Delay(250, lifetime.Token); // the menu it was chosen from closes first
            foreach (var letter in word.ToUpperInvariant())
            {
                draft += letter;
                JS.PlayTile("type", draft.Length - 1);
                StateHasChanged();
                await Task.Delay(90, lifetime.Token);
            }
        }
        catch (OperationCanceledException) { return; }
        finally { openerTyping = false; }
        // The choice leaves the menu with the first guess; typing carries on from the board.
        focusBoard = true;
        await Submit();
    }

    private async Task Press(string key)
    {
        if (disposed || puzzle?.Status != "playing" || submitting || openerTyping) return;
        if (key == "Enter") { await Submit(); return; }
        if (key == "Backspace")
        {
            if (draft.Length > 0) { draft = draft[..^1]; JS.PlayTile("delete", draft.Length); }
        }
        else if (key.Length == 1 && key[0] is >= 'A' and <= 'Z' && draft.Length < 5)
        {
            draft += key;
            JS.PlayTile("type", draft.Length - 1);
        }
        else return;
        message = null; shake = false;
        announcement = draft.Length == 0 ? "Guess cleared." : L["Guess letters {0}.", string.Join(" ", draft.ToCharArray())].Value;
        PublishActivity();
    }

    private async Task Submit()
    {
        if (puzzle is not { Status: "playing" } active) return;
        if (draft.Length != 5) { Warn("Not enough letters"); return; }
        if (active.Guesses.Any(g => string.Equals(g.Word, draft, StringComparison.OrdinalIgnoreCase)))
        {
            Warn("Already guessed");
            return;
        }
        if (active.LocalSolution is { } solution && IsPuzzleWord(solution))
        {
            if (!practice && DayOver && active.Guesses.Length == 0)
            {
                await RefreshToday();
                return;
            }
            SubmitLocally(active, solution);
            return;
        }
        submitting = true; message = null; announcement = ""; shake = false; revealRow = -1;
        try
        {
            var keysBefore = new Dictionary<char, string>(keyboard);
            var updated = await RequestPuzzle(HttpMethod.Post, "guess",
                new { date = active.Date, word = draft.ToLowerInvariant(), guess_count = active.Guesses.Length });
            if (disposed) return;
            if (!practice) confirmed = updated.Guesses.Length;
            LoadPuzzle(updated);
            if (Finished) resultRevealUntil = Environment.TickCount64 +
                (updated.Status == "won" ? WinReviewMilliseconds : RevealMilliseconds);
            revealRow = updated.Guesses.Length - 1;
            NoteEnding();
            HoldReveal(keysBefore, updated.Status);
            NoteGuessedWord(draft);
            draft = "";
            if (updated.Guesses.LastOrDefault() is { } last)
                announcement = RowLabel(revealRow, last.Word.ToUpperInvariant(), last);
            focusResult = Finished;
        }
        catch (FamilyHubApiException error) when (error.StatusCode is 400 or 422)
        {
            if (!disposed) Warn("Not in word list");
        }
        catch (FamilyHubApiException error) when (error.StatusCode == 409)
        {
            if (disposed) return;
            if (!await ReloadAfterConflict()) return;
            if (puzzle?.Date != active.Date)
            {
                draft = ""; revealRow = -1;
                message = "A new daily puzzle is ready.";
            }
            else
            {
                if (puzzle?.Guesses.Any(guess => string.Equals(guess.Word, draft, StringComparison.OrdinalIgnoreCase)) == true)
                    draft = "";
                message = Finished ? null : "The puzzle changed. Check your guesses and try again.";
                focusResult = Finished;
            }
        }
        catch (Exception error) when (IsRequestError(error))
        {
            Session.Report("wordle", "guess_failed", error);
            if (!disposed) message = "Couldn’t check that guess. Press Enter to retry.";
        }
        finally
        {
            if (refreshAfterSubmit) { refreshAfterSubmit = false; await ReloadAfterConflict(quiet: true); }
            submitting = false;
            PublishActivity();
        }
    }

    private async Task<bool> ReloadAfterConflict(bool quiet = false)
    {
        try
        {
            var before = puzzle;
            var updated = await RequestPuzzle(HttpMethod.Get, TodayRequest);
            if (before != puzzle || syncing) return false;
            if (disposed) return false;
            if (module is not null && (puzzle?.Date != updated.Date || familyRevealed && !updated.FamilyRevealed))
            {
                await module.InvokeVoidAsync("protectFamilyFocus", surface, puzzle?.Date != updated.Date || inspectedBoardId != Session.User);
                if (disposed || before != puzzle || syncing) return false;
            }
            var revealChanged = familyRevealed != updated.FamilyRevealed;
            if (puzzle?.Date != updated.Date)
            {
                focusBoard = Finished || puzzle is null;
                draft = ""; revealRow = -1; message = null; focusResult = false;
                announcement = "A new daily puzzle is ready.";
            }
            else if (updated.Guesses.Length != puzzle.Guesses.Length)
            {
                revealRow = -1;
                if (updated.Guesses.Any(guess => string.Equals(guess.Word, draft, StringComparison.OrdinalIgnoreCase)))
                    draft = "";
            }
            RestoreLocalProgress(updated);
            _ = SyncGuesses();
            if (stats is not null || revealChanged) await LoadStats();
            return true;
        }
        catch (Exception error) when (IsRequestError(error))
        {
            Session.Report("wordle", "refresh_failed", error);
            if (!quiet && !disposed) message = "Couldn’t refresh the puzzle. Press Enter to retry.";
            return false;
        }
    }

    public async ValueTask DisposeAsync()
    {
        PauseClock();
        disposed = true;
        StopShared();
        Session.UiActiveChanged -= WordleVisibilityChanged;
        var api = Session.Api;
        lifetime.Cancel(); lifetime.Dispose();
        try
        {
            if (module is not null)
            {
                await module.InvokeVoidAsync("unbind", surface);
                await module.DisposeAsync();
            }
        }
        catch (JSDisconnectedException) { }
        finally { keyboardReference?.Dispose(); }
        await ClearActivity(api);
    }
}
