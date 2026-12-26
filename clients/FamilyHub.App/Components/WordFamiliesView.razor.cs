using System.Text.Json;
using FamilyHub.App.Services;
using FamilyHub.Client.Core;
using Microsoft.AspNetCore.Components;
using Microsoft.JSInterop;

namespace FamilyHub.App.Components;

// One Word Families game on the device: today's family puzzle or a random one. Every guess is saved on the device,
// so leaving the screen or closing the app keeps the game.
public partial class WordFamiliesView : IAsyncDisposable
{
    [Inject] private MusicSession Session { get; set; } = default!;
    [Inject] private IJSRuntime JS { get; set; } = default!;
    [Inject] private TimeProvider Clock { get; set; } = default!;

    private const int HopMs = 650, ShakeMs = 450, RevealMs = 500, LeaveMs = 320;
    private static readonly TimeZoneInfo Budapest = FindBudapest();
    private ElementReference surface, newDialog, helpDialog, statsDialog;
    private IJSObjectReference? module;
    private DotNetObjectReference<WordFamiliesView>? receiver;
    private bool disposed, reducedMotion, checking, hopping, shake, showHelp, showStats, leaving, newOpen;
    private string? newOpener;
    private WordFamiliesGame game = default!;
    private DateOnly today;
    private bool visible;
    private readonly List<string> selected = [];
    private readonly List<int> revealed = [];
    private int? newGroup;
    private string announcement = "";
    private string? focusSelector;
    private long runningSince = -1;
    private readonly CancellationTokenSource lifetime = new();

    private string Key(string seed) => $"wordfamilies-{Session.User}-{seed}";
    private string CurrentKey => $"wordfamilies-{Session.User}-current";

    private bool Finished => game.Finished || elsewhere is not null;
    private bool DailyFinished => game.Daily && Finished && !PastDaily || results.Any(result => result.Seed == WordFamilies.DailySeed(today));

    // Found groups in the order found; after a loss the rest appear one by one; a game finished elsewhere shows all four.
    private bool PastDaily => game.Daily && game.Puzzle.Seed != WordFamilies.DailySeed(today);
    // Yesterday's words stay on the board while someone is in the middle of them.
    private bool PastInProgress => PastDaily && !Finished && DailyBoard.Stays(game.Puzzle.Seed, game.Guesses.Count > 0 || selected.Count > 0, today);
    private IEnumerable<WordFamily> ShownGroups => elsewhere is not null && !game.Finished
        ? game.Puzzle.Groups.OrderBy(group => group.Level)
        : game.FoundGroups.Concat(revealed.Select(level => game.Puzzle.Groups.First(group => group.Level == level)));

    private IEnumerable<string> Remaining => Finished ? [] : game.Remaining;

    protected override void OnInitialized()
    {
        today = LocalDay(Clock.GetUtcNow());
        shares = new(Session, "word-families");
        var current = Preferences.Default.Get(CurrentKey, "");
        if (Load(current) is { Finished: false } saved && (!saved.Daily || DailyBoard.Stays(current, saved.Guesses.Count > 0, today))) Use(saved);
        else Begin(WordFamilies.DailySeed(today), true);
    }

    protected override async Task OnAfterRenderAsync(bool firstRender)
    {
        if (disposed) return;
        if (firstRender)
        {
            try
            {
                module = await JS.InvokeAsync<IJSObjectReference>("import", "./word-families.js");
                receiver = DotNetObjectReference.Create(this);
                reducedMotion = await module.InvokeAsync<bool>("bind", surface, receiver);
                visible = await module.InvokeAsync<bool>("isVisible");
                if (visible) { RefreshDay(); Resume(); }
                _ = WatchDayAsync();
                _ = LoadResultsAsync();
                WatchShared();
                await TakeSharedAsync();
            }
            catch (Exception error) when (error is JSException or JSDisconnectedException or TaskCanceledException) { return; }
        }
        if (module is null) return;
        try
        {
            if (newOpener is { } opener) { newOpener = null; await module.InvokeVoidAsync("open", newDialog, opener); }
            if (showHelp) { showHelp = false; await module.InvokeVoidAsync("open", helpDialog, "wf-help-open"); }
            if (showStats) { showStats = false; await module.InvokeVoidAsync("open", statsDialog, "wf-stats-open"); }
            if (focusSelector is { } target) { focusSelector = null; await module.InvokeVoidAsync("focus", surface, target); }
        }
        catch (Exception error) when (error is JSException or JSDisconnectedException) { }
    }

    private static DateOnly LocalDay(DateTimeOffset now) => DateOnly.FromDateTime(TimeZoneInfo.ConvertTime(now, Budapest).DateTime);

    // Wait for the next local midnight. A Budapest day may be 23 or 25 hours long.
    private async Task WatchDayAsync()
    {
        try
        {
            while (!disposed)
            {
                var now = Clock.GetUtcNow();
                var tomorrow = LocalDay(now).AddDays(1).ToDateTime(TimeOnly.MinValue);
                var midnight = TimeZoneInfo.ConvertTimeToUtc(tomorrow, Budapest);
                await Task.Delay(midnight - now.UtcDateTime + TimeSpan.FromMilliseconds(100), Clock, lifetime.Token);
                if (!disposed && visible) RefreshDay();
            }
        }
        catch (OperationCanceledException) when (disposed) { }
    }

    private void RefreshDay()
    {
        var date = LocalDay(Clock.GetUtcNow());
        if (disposed || checking) return;
        var changed = date != today;
        if (changed) { today = date; Recompute(); }
        if (!changed && !PastDaily) return;
        if ((game.Daily || Finished) && !PastInProgress)
        {
            Pause();
            Save();
            Begin(WordFamilies.DailySeed(today), true);
            Resume();
            focusSelector = "#word-families-title";
        }
        StateHasChanged();
    }

    private static TimeZoneInfo FindBudapest()
    {
        try { return TimeZoneInfo.FindSystemTimeZoneById("Europe/Budapest"); }
        catch (Exception error) when (error is TimeZoneNotFoundException or InvalidTimeZoneException) { return TimeZoneInfo.Local; }
    }

    private WordFamiliesGame? Load(string seed)
    {
        if (seed.Length == 0) return null;
        try { return JsonSerializer.Deserialize<WordFamiliesSave>(Preferences.Default.Get(Key(seed), "")) is { } save ? WordFamiliesGame.Restore(save) : null; }
        catch (JsonException) { return null; }
    }

    private void Use(WordFamiliesGame next)
    {
        game = next;
        selected.Clear();
        revealed.Clear();
        // A lost game shows every group again when it is reopened.
        if (game.Lost) revealed.AddRange(game.Puzzle.Groups.Select(group => group.Level).Where(level => !game.Found.Contains(level)).Order());
        elsewhere = null;
        newGroup = null;
        announcement = "";
        Remember();
    }

    private void Begin(string seed, bool daily)
    {
        Use(Load(seed) is { } saved && saved.Daily == daily ? saved : new WordFamiliesGame(WordFamilies.Generate(seed), daily));
        ApplyRemoteResult();
        Save();
    }

    private void Remember() => Preferences.Default.Set(CurrentKey, game.Puzzle.Seed);

    private void Save()
    {
        Remember();
        Preferences.Default.Set(Key(game.Puzzle.Seed), JsonSerializer.Serialize(game.Save() with { ActiveMs = ActiveMs }));
    }

    // Time counts only while the screen is open and visible.
    private long ActiveMs => game.ActiveMs + (runningSince >= 0 ? Environment.TickCount64 - runningSince : 0);
    private void Resume() { if (visible && !Finished && runningSince < 0) runningSince = Environment.TickCount64; }
    private void Pause() { game.ActiveMs = ActiveMs; runningSince = -1; }

    [JSInvokable]
    public Task Visible(bool visible) => InvokeAsync(() =>
    {
        if (disposed) return;
        this.visible = visible;
        if (visible) { RefreshDay(); Resume(); }
        else { Pause(); Save(); }
    });

    private void Toggle(string word)
    {
        if (Finished || checking) return;
        if (selected.Remove(word)) JS.PlayGameSound("carddrop");
        else
        {
            if (selected.Count >= WordFamilies.Size) { JS.PlayGameSound("nofit"); announcement = L["Four words are picked. Check them or clear one first."].Value; return; }
            selected.Add(word);
            JS.PlayGameSound("cardpick");
        }
        announcement = "";
    }

    private void ClearSelection()
    {
        if (checking || selected.Count == 0) return;
        selected.Clear();
        JS.PlayGameSound("cardsweep");
        announcement = L["Selection cleared."].Value;
    }

    private void Shuffle()
    {
        if (Finished || checking) return;
        game.Shuffle(Random.Shared);
        JS.PlayGameSound("cardshuffle");
        Save();
        announcement = L["Words shuffled."].Value;
    }

    private async Task Submit()
    {
        if (Finished || checking) return;
        if (selected.Count != WordFamilies.Size) { announcement = L["Pick four words, then check."].Value; return; }
        checking = hopping = true;
        newGroup = null;
        announcement = "";
        StateHasChanged();
        if (!await Wait(HopMs)) return;
        hopping = false;
        var (result, group) = game.Submit(selected);
        switch (result)
        {
            case WordGuess.Found:
                newGroup = group!.Level;
                selected.Clear();
                announcement = L["Found: {0}.", group.Name].Value;
                break;
            case WordGuess.Repeated:
                announcement = L["You already tried these four."].Value;
                break;
            default:
                announcement = L[result == WordGuess.OneAway ? "Close: three of these four belong together." : "These four are not a group."].Value;
                shake = true;
                break;
        }
        JS.PlayGameSound(game.Won ? game.Mistakes == 0 ? "best" : "solved" : game.Lost ? "lost" : result switch
        {
            WordGuess.Found => "group", WordGuess.OneAway => "almost", WordGuess.Repeated => "nofit", _ => "wrong"
        });
        if (game.Finished) focusSelector = "#wf-done-title";
        Save();
        StateHasChanged();
        if (shake)
        {
            if (!await Wait(ShakeMs)) return;
            shake = false;
        }
        if (game.Finished) await Finish();
        checking = false;
        // A finished board stays on screen; the new day's words come when the person comes back or opens them.
        if (LocalDay(Clock.GetUtcNow()) is var date && date != today) { today = date; Recompute(); }
        StateHasChanged();
    }

    private async Task Finish()
    {
        Pause();
        Save();
        _ = SubmitResultAsync();
        if (game.Lost)
        {
            // The groups not found appear one after another, plainest first.
            foreach (var level in game.Puzzle.Groups.Select(group => group.Level).Where(level => !game.Found.Contains(level)).Order())
            {
                revealed.Add(level);
                newGroup = level;
                JS.PlayGameSound("carddrop");
                StateHasChanged();
                if (!await Wait(RevealMs)) return;
            }
        }
        announcement = DoneTitle();
    }

    private async Task<bool> Wait(int ms)
    {
        if (reducedMotion) return !disposed;
        try { await Task.Delay(ms, lifetime.Token); }
        catch (OperationCanceledException) { return false; }
        return !disposed;
    }

    private string DoneTitle() => elsewhere is { } other && !game.Finished
        ? L[other.Won ? "Solved on another device" : "Finished on another device"].Value
        : game.Won ? game.Mistakes switch
        {
            0 => L["Perfect: no mistakes"].Value,
            1 => L["Solved with 1 mistake"].Value,
            var count => L["Solved with {0} mistakes", count].Value
        } : L["Not solved this time"].Value;

    // The time and mistakes stand in the comparison beside the board, so the note carries only the daily streak.
    private string DoneNote() => game.Daily && stats is { CurrentStreak: > 0 } summary ? L["Daily streak: {0}.", summary.CurrentStreak].Value : "";

    // This game as a result, set against every other game the player finished on any device.
    private WordFamiliesComparison? Compared()
    {
        var mine = elsewhere is { } other && !game.Finished ? other
            : game.Finished ? new WordFamiliesResult(game.Puzzle.Seed, game.Daily, game.Won, game.Mistakes, game.ActiveMs, string.Concat(game.Found), DateTimeOffset.UtcNow)
            : null;
        return mine is null ? null : WordFamiliesComparison.From(results, mine);
    }

    private string TimesLabel(WordFamiliesComparison compare) => compare.YourMs is { } ms && compare.FasterThan is { } faster
        ? L["Solve times. This game took {0}, faster than {1}% of your other solves.", WordFamiliesStats.Time(ms), faster].Value
        : L["Solve times of your games."].Value;

    private string MistakesLabel(WordFamiliesComparison compare) => compare.FewerThan is { } fewer
        ? L["Mistakes per game. This game had {0}, fewer than {1}% of your other games.", compare.YourMistakes, fewer].Value
        : L["Mistakes per game."].Value;

    private string GroupLabel(WordFamily group) =>
        L["{0}: {1}. {2}", L[WordFamiliesStats.LevelName(group.Level)].Value, group.Name, string.Join(", ", group.Words)].Value;

    private Task OpenNew(string opener)
    {
        if (checking || leaving) return Task.CompletedTask;
        newOpen = true;
        newOpener = opener;
        return Task.CompletedTask;
    }
    private void OpenHelp() => showHelp = true;
    private void OpenStats() { Recompute(); statsOpen = true; showStats = true; }

    private Task PlayDaily() => Start(WordFamilies.DailySeed(today), true);
    private Task PlayFree() => Start(Guid.NewGuid().ToString("N")[..16], false);

    private async Task Start(string seed, bool daily)
    {
        if (leaving) return;
        // The finished board and its comparison slide away first; the new words then deal in one after another.
        if (Finished && !reducedMotion)
        {
            leaving = true;
            StateHasChanged();
            var waited = await Wait(LeaveMs);
            leaving = false;
            if (!waited) return;
        }
        Pause();
        Save();
        Begin(seed, daily);
        JS.PlayGameSound("newboard");
        Resume();
        StateHasChanged();
        await Task.Yield();
        if (module is null) return;
        try { await module.InvokeVoidAsync("closeDialog", newDialog, surface, Finished ? "#wf-done-title" : ".wf-tile"); }
        catch (Exception error) when (error is JSException or JSDisconnectedException) { }
    }

    public async ValueTask DisposeAsync()
    {
        if (disposed) return;
        disposed = true;
        StopShared();
        lifetime.Cancel();
        Pause();
        Save();
        if (module is not null)
        {
            try { await module.InvokeVoidAsync("unbind", surface); await module.DisposeAsync(); }
            catch (Exception error) when (error is JSException or JSDisconnectedException) { }
        }
        receiver?.Dispose();
        lifetime.Dispose();
    }
}
