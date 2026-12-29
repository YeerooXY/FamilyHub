using System.Text.Json;
using FamilyHub.App.Services;
using FamilyHub.Client.Core;
using Microsoft.AspNetCore.Components;
using Microsoft.JSInterop;

namespace FamilyHub.App.Components;

// One Topple board on the device: today's family board or a new one at a chosen level. Every move is saved on the device,
// so leaving the screen or closing the app keeps the game.
public partial class ToppleView : IAsyncDisposable
{
    [Inject] private MusicSession Session { get; set; } = default!;
    [Inject] private IJSRuntime JS { get; set; } = default!;
    [Inject] private TimeProvider Clock { get; set; } = default!;

    private static readonly TimeZoneInfo Budapest = FindBudapest();
    internal static readonly (ToppleMove Move, string Name, string Arrow)[] Arrows =
    [
        (ToppleMove.Up, "Up", "M12 19V5m-6 6 6-6 6 6"), (ToppleMove.Left, "Left", "M19 12H5m6-6-6 6 6 6"),
        (ToppleMove.Down, "Down", "M12 5v14m6-6-6 6-6-6"), (ToppleMove.Right, "Right", "M5 12h14m-6-6 6 6-6 6")
    ];

    private ElementReference surface, helpDialog, statsDialog;
    private PuzzleChooser chooser = null!;
    private GameTrainingView? lessons;
    private TrainingProgress progress = null!;
    private IJSObjectReference? module;
    private DotNetObjectReference<ToppleView>? receiver;
    private bool disposed, newOpen, showNew, showHelp, showStats;
    // The finished panel waits until the block has sunk into the hole on screen.
    private bool finished;
    private ToppleGame game = null!;
    private string announcement = "";
    private string? focusSelector;
    private readonly PuzzleClock playClock = new();
    private DateOnly openedOn;
    private readonly CancellationTokenSource lifetime = new();

    private string Key(string seed) => $"topple-{Session.User}-{seed}";
    private string CurrentKey => $"topple-{Session.User}-current";

    protected override void OnInitialized()
    {
        shares = new(Session, "topple");
        progress = new(Session, "topple");
        var current = Preferences.Default.Get(CurrentKey, "");
        if (Load(current) is { } saved && (!saved.Daily || IsToday(saved.Board.Seed) || !saved.Solved && DailyBoard.Stays(saved.Board.Seed, saved.Moves > 0, Today()))) Use(saved);
        else Begin(Topple.Daily(Today(), NextDailyLevel()), true);
        Session.UiActiveChanged += NativeVisibilityChanged;
    }

    protected override async Task OnAfterRenderAsync(bool firstRender)
    {
        if (disposed) return;
        try
        {
            if (firstRender)
            {
                module = await JS.InvokeAsync<IJSObjectReference>("import", "./topple.js");
                receiver = DotNetObjectReference.Create(this);
                await module.InvokeVoidAsync("bind", surface, receiver);
                await DrawBoardAsync();
                playClock.Visible = await module.InvokeAsync<bool>("isVisible");
                Resume();
                _ = WatchDayAsync();
                _ = LoadResultsAsync();
                WatchShared();
                await TakeSharedAsync();
            }
            if (module is null) return;
            if (showNew) { showNew = false; await module.InvokeVoidAsync("open", chooser.Dialog, "tp-new-open"); }
            if (newOpen && !picturesDrawn && pictures is { } boards && pictureDay == Today()) { picturesDrawn = true; await module.InvokeVoidAsync("pictures", surface, boards.Select(Picture)); }
            if (showHelp) { showHelp = false; await module.InvokeVoidAsync("open", helpDialog, "tp-help-open"); }
            if (showStats) { showStats = false; await module.InvokeVoidAsync("open", statsDialog, "tp-stats-open"); }
            if (focusSelector is { } target) { focusSelector = null; await module.InvokeVoidAsync("focus", surface, target); }
        }
        catch (Exception error) when (error is JSException or JSDisconnectedException or TaskCanceledException) { }
    }

    internal static object Pose(ToppleState at, bool fell = false, ToppleMove move = ToppleMove.Up) =>
        new { at.Row, at.Column, Lie = (int)at.Lie, at.Bridge, at.Gone, Fell = fell, Move = (int)move };

    // The fewest moves you had needed for this board when you solved it again.
    private int? before;
    private bool Improved => game.Solved && game.Moves < before;
    private string ResultNote => SolvedInFewest ? Improved ? L["The fewest possible, {0} fewer than before", before! - game.Moves].Value : L["The fewest possible"].Value
        : before is not { } earlier ? L["{0} more than the fewest", game.Moves - game.Board.Best].Value
        : Improved ? L["New best, {0} fewer than before", earlier - game.Moves].Value
        : game.Moves == earlier ? L["Same as your best"].Value : L["{0} more than your best", game.Moves - earlier].Value;

    private bool SolvedInFewest => game.Solved && game.Moves == game.Board.Best;

    // Every place the block stood on a board solved in the fewest moves; the page lays that way in gold.
    private IEnumerable<object>? FewestWay => SolvedInFewest ? game.Steps.Select(step => Pose(step.At)).Prepend(Pose(game.Board.Start)) : null;

    private async Task DrawBoardAsync()
    {
        if (module is null) return;
        try { await module.InvokeVoidAsync("show", surface, game.Board.Floor, Pose(game.At), FewestWay); }
        catch (Exception error) when (error is JSException or JSDisconnectedException) { }
    }

    /// <summary>One tip of the block. The page asks for them one after another and shows each before the next, so quick presses all count.</summary>
    [JSInvokable]
    public async Task<object?> Move(int direction)
    {
        object? reply = null;
        await InvokeAsync(() =>
        {
            if (disposed || finished || direction is < 0 or > 3) return;
            var (landing, gone) = (game.At.Tip((ToppleMove)direction), game.At.Gone);
            if (game.Tip((ToppleMove)direction) is not { } step) return;
            if (game.Solved)
            {
                Pause();
                before = results.FirstOrDefault(result => result.Seed == game.Board.Seed)?.Moves;
                SubmitResult();
            }
            else announcement = step.Fell ? L["The block fell and is back on row {0}, column {1}.", step.At.Row + 1, step.At.Column + 1].Value
                : (step.At.Row, step.At.Column) != (landing.Row, landing.Column) ? L["The lift took the block to row {0}, column {1}.", step.At.Row + 1, step.At.Column + 1].Value
                : Place(step.At);
            if (!game.Solved && step.At.Gone != gone) announcement += " " + L["The tile behind the block fell."].Value;
            Save();
            StateHasChanged();
            reply = new { Step = Pose(step.At, step.Fell, step.Move), game.Solved, Way = FewestWay, Improved };
        });
        return reply;
    }

    private string Place(ToppleState at) => at.Lie switch
    {
        ToppleLie.Upright => L["Row {0}, column {1}, upright", at.Row + 1, at.Column + 1].Value,
        ToppleLie.Across => L["Row {0}, columns {1} and {2}", at.Row + 1, at.Column + 1, at.Column + 2].Value,
        _ => L["Rows {0} and {1}, column {2}", at.Row + 1, at.Row + 2, at.Column + 1].Value
    };

    /// <summary>The block has sunk into the hole on screen.</summary>
    [JSInvokable]
    public Task Landed() => InvokeAsync(() =>
    {
        if (disposed || finished || !game.Solved) return;
        ShowFinished();
        announcement = DoneTitle;
        focusSelector = "#tp-done-title";
        _ = LoadSolvesAsync();
        StateHasChanged();
    });

    private string DoneTitle => SolvedInFewest ? L["Solved in the fewest moves, {0}", game.Moves].Value : L["Solved in {0} moves", game.Moves].Value;

    private async Task StartOver()
    {
        if (game.Moves == 0) return;
        game.StartOver();
        finished = false;
        shownId = "";
        Resume();
        Save();
        announcement = Place(game.At);
        focusSelector = ".tp-board";
        await DrawBoardAsync();
    }

    private DateOnly Today() => DateOnly.FromDateTime(TimeZoneInfo.ConvertTime(Clock.GetUtcNow(), Budapest).DateTime);
    private DateOnly? PastDay(string seed) => Shapes.TryParseDaily(seed, out var day) && day != Today() ? day : null;
    private string DayName(DateOnly day) => day.ToString(Language.Hungarian ? "MMM d." : "ddd d MMM", Language.Culture);

    // As in Sudoku and Shapes: a daily or finished board left from yesterday moves on to the new day's board at midnight and when
    // the app comes back. A board in progress stays.
    private async Task WatchDayAsync()
    {
        try
        {
            while (!disposed)
            {
                var midnight = TimeZoneInfo.ConvertTimeToUtc(Today().AddDays(1).ToDateTime(TimeOnly.MinValue), Budapest);
                var watchedDay = Today();
                var untilMidnight = midnight - Clock.GetUtcNow().UtcDateTime + TimeSpan.FromMilliseconds(100);
                await Task.Delay(TimeSpan.FromMilliseconds(Math.Clamp(untilMidnight.TotalMilliseconds, 1, 30000)), Clock, lifetime.Token);
                await InvokeAsync(async () =>
                {
                    if (disposed) return;
                    if (playClock.Running) Save();
                    if (watchedDay != Today()) { await RefreshDayAsync(); StateHasChanged(); }
                });
            }
        }
        catch (OperationCanceledException) when (disposed) { }
    }

    private bool PastInProgress => game.Daily && !game.Solved && !IsToday(game.Board.Seed) && DailyBoard.Stays(openedOn, game.Moves > 0, Today());

    private async Task RefreshDayAsync()
    {
        if (disposed || openedOn == Today() || !game.Daily && !game.Solved || PastInProgress) return;
        await KeepFocusAsync();
        Pause();
        Save();
        Begin(Topple.Daily(Today(), NextDailyLevel()), true);
        Resume();
        announcement = L["Today's puzzle, {0}", L[LevelName(game.Board.Level)].Value].Value;
        StateHasChanged();
        await DrawBoardAsync();
    }

    // Another board takes over by itself: if the keyboard was on a control that is about to go, focus moves to the title.
    private async Task KeepFocusAsync()
    {
        try { if (module is not null && await module.InvokeAsync<bool>("onControls", surface)) focusSelector = "#topple-title"; }
        catch (Exception error) when (error is JSException or JSDisconnectedException) { }
    }

    private static TimeZoneInfo FindBudapest()
    {
        try { return TimeZoneInfo.FindSystemTimeZoneById("Europe/Budapest"); }
        catch (Exception error) when (error is TimeZoneNotFoundException or InvalidTimeZoneException) { return TimeZoneInfo.Local; }
    }

    private ToppleGame? Load(string seed)
    {
        if (seed.Length == 0) return null;
        try { return JsonSerializer.Deserialize<ToppleSave>(Preferences.Default.Get(Key(seed), "")) is { } save ? ToppleGame.Restore(save) : null; }
        catch (JsonException) { return null; }
    }

    private void Use(ToppleGame next)
    {
        game = next;
        announcement = "";
        openedOn = Today();
        ShowFinished();
        Remember();
    }

    private void Begin(ToppleBoard board, bool daily)
    {
        var saved = Load(board.Seed) is { } found && found.Daily == daily ? found : null;
        // Solved on another device: show that solution, unless the board is being played again here for fewer moves.
        if (saved is not ({ Solved: true } or { Retry: true }) && results.FirstOrDefault(result => result.Seed == board.Seed) is { } remote)
            saved = ToppleGame.FromResult(remote, board) ?? saved;
        Use(saved ?? new ToppleGame(board, daily));
        Save();
    }

    private void Remember() => Preferences.Default.Set(CurrentKey, game.Board.Seed);

    private void Save()
    {
        Remember();
        Preferences.Default.Set(Key(game.Board.Seed), JsonSerializer.Serialize(game.Save() with { ActiveMs = ActiveMs }));
    }

    // Time counts only while the screen is open and visible.
    private long ActiveMs => playClock.Elapsed(game.ActiveMs, Environment.TickCount64);
    private void Resume() => playClock.Resume(Session.UiActive && lessons?.IsOpen != true, game.Solved, Environment.TickCount64);
    private void Pause() => game.ActiveMs = playClock.Pause(game.ActiveMs, Environment.TickCount64);
    private void NativeVisibilityChanged() => _ = InvokeAsync(() =>
    {
        if (disposed) return;
        if (Session.UiActive) Resume();
        else { Pause(); Save(); }
    });

    [JSInvokable]
    public Task Visible(bool visible) => InvokeAsync(async () =>
    {
        if (disposed) return;
        playClock.Visible = visible;
        if (!visible) { Pause(); Save(); return; }
        await RefreshDayAsync();
        StateHasChanged();
        Resume();
        await LoadSolvesAsync();
    });

    private string TileName(char tile) => L[tile switch { '#' => "floor", '~' => "weak tile", 'o' => "switch", '=' => "bridge", 'O' => "lift tile", 'v' => "falling tile", 'X' => "hole", _ => "gap" }].Value;
    private static string LevelName(ToppleLevel level) => level switch { ToppleLevel.Easy => "Easy", ToppleLevel.Medium => "Medium", ToppleLevel.Hard => "Hard", _ => "Impossible" };

    private static string Time(long ms)
    {
        var seconds = Math.Max(0, ms) / 1000;
        return seconds >= 3600 ? $"{seconds / 3600}:{seconds / 60 % 60:00}:{seconds % 60:00}" : $"{seconds / 60}:{seconds % 60:00}";
    }

    private void OpenNew() { Save(); newOpen = true; showNew = true; picturesDrawn = false; _ = CutPicturesAsync(); }

    // Today's three boards for the small pictures. They are cut away from the screen's thread, once a day.
    private ToppleBoard[]? pictures;
    private DateOnly pictureDay;
    private bool picturesDrawn;
    private async Task CutPicturesAsync()
    {
        var day = Today();
        if (pictures is not null && pictureDay == day) return;
        var cut = await Task.Run(() => Enum.GetValues<ToppleLevel>().Select(level => Topple.Daily(day, level)).ToArray());
        if (disposed) return;
        (pictures, pictureDay) = (cut, day);
        StateHasChanged();
    }

    // The board as it stands: the block where you left it, or the gold way of one solved in the fewest moves.
    private object Picture(ToppleBoard board)
    {
        var played = DailyResult(board.Level) is { } result ? ToppleGame.FromResult(result, board) : Load(board.Seed);
        return new
        {
            Level = LevelName(board.Level), board.Floor, At = Pose(played?.At ?? board.Start), Solved = played?.Solved == true,
            Way = played is { Solved: true } && played.Moves == board.Best ? played.Steps.Select(step => Pose(step.At)).Prepend(Pose(board.Start)) : null
        };
    }

    private IReadOnlyList<PuzzleChooser.Choice> TodayChoices() => [.. Enum.GetValues<ToppleLevel>().Select(level => new PuzzleChooser.Choice(LevelName(level), DailyNote(level),
        DailySolvedMoves(level) is not null, SolvedInFewestToday(level), CanvasPicture, () => Start(Topple.Daily(Today(), level), true)))];
    private static readonly RenderFragment CanvasPicture = builder => builder.AddMarkupContent(0, "<canvas></canvas>");
    private Task StartFree(string level) => StartNew(Enum.Parse<ToppleLevel>(level));
    private void OpenStats() { stats = ToppleStatistics.From(results, Today()); showStats = true; }

    // Every day has an easy, a medium and a hard board for the family (owner, 21 Dec 2026). The screen opens on the first
    // one not solved yet, starting with the weekday's level (easy early in the week, hard at the weekend).
    private bool IsToday(string seed) => Shapes.TryParseDaily(seed, out var day) && day == Today();
    private ToppleLevel NextDailyLevel()
    {
        var featured = Topple.DailyLevel(Today());
        return Enum.GetValues<ToppleLevel>().OrderBy(level => level == featured ? -1 : (int)level).FirstOrDefault(level => DailySolvedMoves(level) is null, featured);
    }
    private int? DailySolvedMoves(ToppleLevel level)
    {
        return DailyResult(level)?.Path.Length ?? (Load(Shapes.DailySeed(Today(), level.ToString())) is { Solved: true } saved ? saved.Moves : null);
    }
    private ToppleResult? DailyResult(ToppleLevel level)
    {
        var seed = Shapes.DailySeed(Today(), level.ToString());
        return results.FirstOrDefault(result => result.Seed == seed);
    }
    private bool SolvedInFewestToday(ToppleLevel level) => DailyResult(level) is { } result ? result.Moves == result.Best
        : Load(Shapes.DailySeed(Today(), level.ToString())) is { Solved: true } saved && saved.Moves == saved.Board.Best;
    private string DailyNote(ToppleLevel level)
    {
        if (DailySolvedMoves(level) is { } moves) return L["{0} moves", moves].Value;
        var seed = Shapes.DailySeed(Today(), level.ToString());
        return (game.Board.Seed == seed ? game : Load(seed)) is { Moves: > 0 } playing
            ? L["{0} so far", L["{0} moves", playing.Moves].Value].Value : L["Not started"].Value;
    }

    private Task StartNew(ToppleLevel level) => Start(Topple.Generate(Topple.NewSeed(level), level), false);

    private async Task Start(ToppleBoard board, bool daily)
    {
        Pause();
        Save();
        Begin(board, daily);
        JS.PlayGameSound("newboard");
        Resume();
        announcement = daily && PastDay(board.Seed) is { } past ? DayName(past)
            : SharedFrom is { } from ? SharedText.Puzzle(L, from) + ", " + L[LevelName(board.Level)].Value
            : L[daily ? "Today's puzzle, {0}" : "New puzzle, {0}", L[LevelName(board.Level)].Value].Value;
        _ = LoadSolvesAsync();
        StateHasChanged();
        await Task.Yield();
        if (module is null) return;
        await DrawBoardAsync();
        try { await module.InvokeVoidAsync("closeDialog", chooser.Dialog, surface, finished ? "#tp-done-title" : ".tp-board"); }
        catch (Exception error) when (error is JSException or JSDisconnectedException) { }
    }

    public async ValueTask DisposeAsync()
    {
        if (disposed) return;
        disposed = true;
        Session.UiActiveChanged -= NativeVisibilityChanged;
        StopShared();
        lifetime.Cancel();
        lifetime.Dispose();
        Pause();
        Save();
        if (module is not null)
        {
            try { await module.InvokeVoidAsync("unbind", surface); await module.DisposeAsync(); }
            catch (Exception error) when (error is JSException or JSDisconnectedException or TaskCanceledException) { }
        }
        receiver?.Dispose();
    }
}
