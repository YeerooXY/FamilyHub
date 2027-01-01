using System.Globalization;
using System.Text.Json;
using FamilyHub.Client.Core;
using Microsoft.AspNetCore.Components;
using Microsoft.AspNetCore.Components.Web;
using Microsoft.JSInterop;
using static FamilyHub.App.Components.WordleModels;

namespace FamilyHub.App.Components;

public partial class DailyWordle
{
    private FamilyBoard[] familyBoards = [];
    private bool fetchingFamily, familyRevealed;
    private string? lastFamilySnapshot;
    private WordleFamilyDialogs? familyDialogs;
    private Recap? recap;
    private bool openingRecap, recapOpen, showMemberBoard, showRecap;
    private Statistics? stats;
    private bool loadingStats, statsError;
    private string? inspectedBoardId, memberOpenerId, familyFocus;
    private int memberResetKey;
    private ElementReference resultsDialog, previewDialog;
    private WordleResults? results;
    private WordlePreview? preview;
    private bool resultsOpen, showResults, previewOpen, showPreview;

    private string RecapKey => $"wordle.recap:{Session.Server}:{Session.User}";
    private FamilyBoard? InspectedBoard => familyBoards.FirstOrDefault(board => board.Id == inspectedBoardId)
        ?? (inspectedBoardId == Session.User && puzzle is not null
            ? new FamilyBoard(Session.User, Session.Profiles.FirstOrDefault(profile => profile.Id == Session.User)?.Name ?? L["Your board"].Value,
                [], null)
            : null);

    private void OpenResults() { resultsOpen = true; showResults = true; }
    // Past words replaces the board while it is open; closing returns focus to its button (owner, 11 Dec 2026).
    private bool pastOpen;
    // The board leaves the screen meanwhile, and its last guess must not turn over again when it is back.
    private string? settledBoard;
    private string BoardKey => $"{practiceGame}:{puzzle?.Date}:{puzzle?.Guesses.Length}";
    private void OpenPastWords() { pastOpen = true; settledBoard = BoardKey; }
    private async Task ClosePastWords()
    {
        pastOpen = false;
        StateHasChanged();
        await Task.Yield();
        await JS.InvokeVoidAsync("familyhub.focus", "dw-menu-open");
    }

    // Every finished board of the day, with its words, for the full-screen results.
    private List<WordleResults.ResultBoard> ResultBoards => familyBoards
        .Select(board =>
        {
            var own = board.Id == Session.User;
            var rows = BoardRows(board);
            var words = (own ? DailyPuzzle?.Guesses ?? board.Guesses : board.Guesses)?.Select(guess => guess.Word).ToArray() ?? [];
            var review = own ? DailyPuzzle?.Review ?? board.Review : board.Review;
            var profile = Session.Profiles.FirstOrDefault(p => p.Id == board.Id) ?? new ListenerProfile { Id = board.Id, Name = board.Name };
            var opener = DailyPuzzle?.Opener is { Length: 5 } family && words.FirstOrDefault() == family;
            return new WordleResults.ResultBoard(board.Id, board.Name, profile, own, rows, words, BoardTime(board), review?.HardRules == true, review?.Outcome, opener);
        })
        .Where(board => board.Rows.Length > 0 && (board.Rows[^1].All(mark => mark == "correct") || board.Rows.Length == 6))
        .ToList();

    private string PreviewDate => DateOnly.TryParseExact(puzzle?.Date, "yyyy-MM-dd", CultureInfo.InvariantCulture, DateTimeStyles.None, out var today)
        ? today.AddDays(1).ToString("yyyy-MM-dd", CultureInfo.InvariantCulture) : "";

    private void OpenPreview() { previewOpen = true; showPreview = true; }
    private Task PreviewKey(KeyboardEventArgs e) => preview?.HandleKey(e) ?? Task.CompletedTask;

    private async Task ShowRecap()
    {
        if (module is null || disposed || openingRecap || !familyRevealed ||
            stats?.Insights?.Recap is not { Results.Length: > 0 } found ||
            revealRow >= 0 || string.CompareOrdinal(Preferences.Default.Get(RecapKey, ""), found.Date) >= 0)
            return;
        var day = puzzle?.Date;
        openingRecap = true;
        try
        {
            if (!await module.InvokeAsync<bool>("canOpenRecap", lifetime.Token, surface) || disposed) return;
            var claim = await Request<RecapClaim>(HttpMethod.Post, "recap", new { date = found.Date });
            if (!claim.Show || disposed || !familyRevealed || day != puzzle?.Date) return;
            Preferences.Default.Set(RecapKey, found.Date);
            recap = found;
            showRecap = true;
            StateHasChanged();
        }
        catch (Exception error) when (IsRequestError(error) || error is JSDisconnectedException) { }
        finally { openingRecap = false; }
    }

    private void ApplyFamily(FamilyBoard[] boards, bool revealed)
    {
        familyRevealed = revealed;
        if (!revealed) { recap = null; showRecap = false; recapOpen = false; }
        lastFamilySnapshot = null;
        familyBoards = boards.Where(b =>
            b is not null && !string.IsNullOrWhiteSpace(b.Id) && (revealed || b.Id == Session.User || b.Finished || DailyDone) &&
            b.Rows is { Length: <= 6 } &&
            b.Rows.All(row => row is { Length: 5 } && row.All(mark => Array.IndexOf(Marks, mark) >= 0)))
            .Select(board => board with { Guesses = board.Guesses?.Where(ValidGuess).Take(6).ToArray() }).ToArray();
    }

    // While a free-play word is on the board, the family boards keep showing the daily result.
    private Puzzle? DailyPuzzle => practice ? dailySnapshot : puzzle;
    private bool DailyDone => DailyPuzzle?.Status is "won" or "lost";

    // Watching (owner, 12 Dec 2026): once your daily word is done, the boards still being played refresh every few
    // seconds while Wordle is on screen, and stop when everyone has finished or the page is hidden.
    private bool watchLoopRunning;
    private bool Watching => DailyDone && DailyPuzzle?.Past != true && liveVisible && Session.UiActive && !disposed &&
        familyBoards.Any(board => board.Id != Session.User && !board.Finished);

    private void StartWatching()
    {
        if (watchLoopRunning || !Watching) return;
        watchLoopRunning = true;
        _ = InvokeAsync(async () =>
        {
            try
            {
                while (Watching)
                {
                    // An open board that someone is typing into refreshes faster, so the letters keep up with them.
                    await Task.Delay(await WatchingTyping() ? 1500 : 4000);
                    if (Watching) await RefreshFamily();
                }
            }
            finally { watchLoopRunning = false; }
        });
    }
    private async Task<bool> WatchingTyping()
    {
        if (InspectedBoard is not { PlayingNow: true, Finished: false } || module is null || familyDialogs is null) return false;
        try { return await module.InvokeAsync<bool>("isOpen", familyDialogs.MemberDialog); }
        catch (Exception error) when (error is JSException or JSDisconnectedException) { return false; }
    }

    private string[][] BoardRows(FamilyBoard board) => WordleModels.BoardRows(board, Session.User, DailyPuzzle);
    private long? BoardTime(FamilyBoard board) => WordleModels.BoardTime(board, Session.User, DailyPuzzle);

    private void OpenFamilyBoard(string id, bool automatic = false)
    {
        if (!automatic) { reviewRequest++; resultRevealUntil = 0; }
        memberResetKey++;
        inspectedBoardId = id;
        memberOpenerId = automatic ? null : "dw-board-" + id;
        showMemberBoard = true;
    }

    private string BoardDescription(string label, string[][] rows) =>
        string.Join(". ", new[] { label }.Concat(rows.Select((row, i) =>
            L["Guess {0}: {1}", i + 1, string.Join(", ", row.Select(MarkLabel))].Value)));

    [JSInvokable]
    public Task UpdateLiveFamily(bool visible) => InvokeAsync(async () =>
    {
        if (disposed) return;
        liveVisible = visible;
        PublishActivity();
        if (visible && Session.UiActive && DailyDone) await RefreshFamily();
        StartWatching();
    });

    private async Task RefreshFamily()
    {
        if (disposed || fetchingFamily || puzzle is null) return;
        fetchingFamily = true;
        try
        {
            var response = await Request<JsonElement>(HttpMethod.Get, DailyPuzzle is { Past: true } past ? "family?date=" + past.Date : "family");
            if (disposed) return;
            var snapshot = response.GetRawText();
            if (snapshot == lastFamilySnapshot)
            {
                if (familyRevealed && stats?.FamilyTotals is null && !statsError) await LoadStats();
                return;
            }
            var data = response.Deserialize<FamilySnapshot>(JsonSerializerOptions.Web);
            if (data is { Family: { } boards } && data.Date == DailyPuzzle?.Date)
            {
                if (module is not null && familyRevealed && !data.FamilyRevealed)
                    await module.InvokeVoidAsync("protectFamilyFocus", surface, inspectedBoardId != Session.User);
                if (module is not null) familyFocus = await module.InvokeAsync<string?>("familyFocus", surface);
                if (disposed || data.Date != DailyPuzzle?.Date) { familyFocus = null; return; }
                var revealChanged = familyRevealed != data.FamilyRevealed;
                ApplyFamily(boards, data.FamilyRevealed);
                lastFamilySnapshot = snapshot;
                StateHasChanged();
                StartWatching();
                if (revealChanged) await LoadStats();
            }
        }
        catch (Exception error) when (IsRequestError(error)) { Session.Report("wordle", "family_load_failed", error); }
        finally { fetchingFamily = false; }
    }

    private async Task OpenHelp()
    {
        if (module is null) earlyTap = OpenHelp;
        else if (familyDialogs is not null) await module.InvokeVoidAsync("open", familyDialogs.HelpDialog);
    }

    private async Task LoadStats()
    {
        // The puzzle still uses the statistics response to claim yesterday’s recap.
        if (loadingStats) return;
        var date = puzzle?.Date;
        loadingStats = true;
        StateHasChanged();
        try
        {
            var loaded = await Request<Statistics>(HttpMethod.Get, "stats");
            if (disposed || date != puzzle?.Date) return;
            if (loaded?.Personal?.Distribution is not { Length: 6 } || loaded.Family is null || loaded.History is null
                || loaded.Family.Any(member => member is null || string.IsNullOrWhiteSpace(member.Name))
                || loaded.History.Any(item => item is null || string.IsNullOrWhiteSpace(item.Date)))
                throw new JsonException("Invalid puzzle statistics.");
            stats = loaded with
            {
                Family = loaded.Family.Select(member => member with
                {
                    Favorites = member.Favorites?.Where(favorite => favorite is not null && IsPuzzleWord(favorite.Word) && favorite.Count > 0).Take(10).ToArray()
                }).ToArray()
            };
            statsError = false;
        }
        catch (Exception error) when (IsRequestError(error)) { Session.Report("wordle", "stats_load_failed", error); statsError = !disposed; }
        finally { loadingStats = false; if (!disposed) StateHasChanged(); }
        if (!statsError) await ShowRecap();
    }
}
