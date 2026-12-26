using System.Text.Json;
using FamilyHub.App.Services;
using FamilyHub.Client.Core;
using Microsoft.AspNetCore.Components;
using Microsoft.JSInterop;

namespace FamilyHub.App.Components;

// One Shapes board on the device: today's family board or a new one at a chosen level. Every move is saved on the device,
// so leaving the screen or closing the app keeps the game.
public partial class ShapesView : IAsyncDisposable
{
    [Inject] private MusicSession Session { get; set; } = default!;
    [Inject] private IJSRuntime JS { get; set; } = default!;
    [Inject] private TimeProvider Clock { get; set; } = default!;

    private static readonly TimeZoneInfo Budapest = FindBudapest();
    private ElementReference surface, helpDialog, statsDialog;
    private PuzzleChooser chooser = null!;
    private GameTrainingView? lessons;
    private TrainingProgress progress = null!;
    private IJSObjectReference? module;
    private DotNetObjectReference<ShapesView>? receiver;
    private bool disposed, celebrate, newOpen, showNew, showHelp, showStats, focusBoard;
    private ShapesGame game = null!;
    private int? selected;
    private Square cursor;
    private Square? hover;
    private string announcement = "";
    private string? focusSelector;
    private readonly PuzzleClock playClock = new();
    private DateOnly openedOn;
    private readonly CancellationTokenSource lifetime = new();
    // The last turn or flip, so only that piece shows the movement in the tray.
    private (int Piece, bool Flip, int Count) reoriented = (-1, false, 0);

    private string Key(string seed) => $"shapes-{Session.User}-{seed}";
    private string CurrentKey => $"shapes-{Session.User}-current";

    protected override void OnInitialized()
    {
        shares = new(Session, "shapes");
        progress = new(Session, "shapes");
        var current = Preferences.Default.Get(CurrentKey, "");
        if (Load(current) is { } saved && (!saved.Daily || IsToday(saved.Puzzle.Seed) || !saved.Solved && DailyBoard.Stays(saved.Puzzle.Seed, saved.Moves > 0, Today()))) Use(saved);
        else Begin(Shapes.Daily(Today(), NextDailyLevel()), true);
        Session.UiActiveChanged += NativeVisibilityChanged;
    }

    protected override async Task OnAfterRenderAsync(bool firstRender)
    {
        if (disposed) return;
        if (firstRender)
        {
            try
            {
                module = await JS.InvokeAsync<IJSObjectReference>("import", "./shapes.js");
                receiver = DotNetObjectReference.Create(this);
                await module.InvokeVoidAsync("bind", surface, receiver);
                playClock.Visible = await module.InvokeAsync<bool>("isVisible");
                Resume();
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
            if (showNew) { showNew = false; await module.InvokeVoidAsync("open", chooser.Dialog, "sh-new-open"); }
            if (showHelp) { showHelp = false; await module.InvokeVoidAsync("open", helpDialog, "sh-help-open"); }
            if (showStats) { showStats = false; await module.InvokeVoidAsync("open", statsDialog, "sh-stats-open"); }
            if (focusBoard) { focusBoard = false; await module.InvokeVoidAsync("focusCell", surface, cursor.Row, cursor.Column); }
            if (focusSelector is { } target) { focusSelector = null; await module.InvokeVoidAsync("focus", surface, target); }
        }
        catch (Exception error) when (error is JSException or JSDisconnectedException) { }
    }

    private DateOnly Today() => DateOnly.FromDateTime(TimeZoneInfo.ConvertTime(Clock.GetUtcNow(), Budapest).DateTime);

    // As in Sudoku: the screen stays open in the background, so a daily or finished board left from yesterday moves on to the
    // new day's board at midnight and when the app comes back. A board in progress stays.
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

    private bool PastInProgress => game.Daily && !game.Solved && !IsToday(game.Puzzle.Seed) && DailyBoard.Stays(openedOn, game.Moves > 0, Today());

    private async Task RefreshDayAsync()
    {
        if (disposed || openedOn == Today() || !game.Daily && !game.Solved || PastInProgress) return;
        await KeepFocusAsync();
        Pause(); Save();
        Begin(Shapes.Daily(Today(), NextDailyLevel()), true);
        Recompute();
        Resume();
        announcement = L["Today's puzzle, {0}", L[LevelName(game.Puzzle.Level)].Value].Value;
        StateHasChanged();
    }

    // Another board takes over by itself: if the keyboard was on the old one, its control is about to go, so focus moves to the title.
    private async Task KeepFocusAsync()
    {
        try { if (module is not null && await module.InvokeAsync<bool>("onBoard", surface)) focusSelector = "#shapes-title"; }
        catch (Exception error) when (error is JSException or JSDisconnectedException) { }
    }

    private static TimeZoneInfo FindBudapest()
    {
        try { return TimeZoneInfo.FindSystemTimeZoneById("Europe/Budapest"); }
        catch (Exception error) when (error is TimeZoneNotFoundException or InvalidTimeZoneException) { return TimeZoneInfo.Local; }
    }

    private ShapesGame? Load(string seed)
    {
        if (seed.Length == 0) return null;
        try { return JsonSerializer.Deserialize<ShapesSave>(Preferences.Default.Get(Key(seed), "")) is { } save ? ShapesGame.Restore(save) : null; }
        catch (JsonException) { return null; }
    }

    private void Use(ShapesGame next)
    {
        game = next;
        selected = null;
        hover = null;
        cursor = new(0, 0);
        celebrate = false;
        announcement = "";
        openedOn = Today();
        reoriented = (-1, false, reoriented.Count);
        ringNote = game.Puzzle.Rings.Count > 0 && !Preferences.Default.Get(RingsKnownKey, false);
        ShowFinished();
        FindSolutions();
        Remember();
    }

    private void Begin(ShapesPuzzle puzzle, bool daily)
    {
        var saved = Load(puzzle.Seed) is { } found && found.Daily == daily ? found : null;
        // Solved on another device: show that solution.
        if (saved is not { Solved: true } && results.FirstOrDefault(result => result.Seed == puzzle.Seed) is { } remote)
            saved = ShapesGame.FromResult(remote, puzzle) ?? saved;
        Use(saved ?? new ShapesGame(puzzle, daily));
        Save();
    }

    private void Remember() => Preferences.Default.Set(CurrentKey, game.Puzzle.Seed);

    private void Save()
    {
        Remember();
        Preferences.Default.Set(Key(game.Puzzle.Seed), JsonSerializer.Serialize(game.Save() with { ActiveMs = ActiveMs }));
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

    // Keys the board does not get from its buttons: R, F and Delete. On a solved board the arrows step through the order.
    [JSInvokable]
    public Task OnKey(string key, bool fromBoard, int? under) => InvokeAsync(async () =>
    {
        if (disposed || clearing) return;
        if (game.Solved)
        {
            if (key is "ArrowLeft" or "ArrowRight") { Step(key == "ArrowLeft" ? -1 : 1); StateHasChanged(); }
            return;
        }
        // R and F act on the picked piece, or else on the piece under the keyboard cursor or the mouse. Delete takes back the piece under the cursor.
        var owner = fromBoard ? game.Owners()[cursor.Row, cursor.Column] : -1;
        if (owner >= 0 && (selected is null || key is "Delete" or "Backspace")) selected = owner;
        else if (selected is null && under is >= 0 and var pointed && pointed < game.Puzzle.Pieces.Count) selected = pointed;
        switch (key)
        {
            case "r" or "R": Reorient(false); break;
            case "f" or "F": Reorient(true); break;
            case "h" or "H": await Hint(); break;
            case "Delete" or "Backspace": TakeBack(); break;
        }
        focusBoard = fromBoard;
        StateHasChanged();
    });

    // A drag starts. The piece in the hand is the only one in play, so an earlier pick ends and its outline leaves the board.
    [JSInvokable]
    public Task Lifted() => InvokeAsync(() =>
    {
        if (disposed || selected is null) return;
        (selected, hover) = (null, null);
        StateHasChanged();
    });

    // A piece dragged onto the board: its top-left corner goes to that cell. Dropped outside, a placed piece goes back.
    // Turns are the R and F keys pressed while it was dragged, in order.
    [JSInvokable]
    public Task Drop(int piece, int row, int column, bool onBoard, string turns) => InvokeAsync(() =>
    {
        if (disposed || game.Solved || clearing || piece < 0 || piece >= game.Puzzle.Pieces.Count) return;
        var orientation = turns.Aggregate(game[piece].Orientation, (now, turn) => turn == 'F' ? Shapes.Flipped(now) : Shapes.Turned(now));
        // A piece turned in the hand keeps that turn when it ends up in the tray.
        if (!onBoard && game[piece].OnBoard) { selected = piece; TakeBack(); }
        game.TurnTo(piece, orientation, turns.Length);
        if (onBoard)
        {
            selected = piece;
            Put(piece, new(orientation, row, column));
        }
        if (!game.Solved) Save();
        StateHasChanged();
    });

    // Hovering only changes the drop preview, so with no piece picked there is nothing to redraw.
    private bool skipRender;
    protected override bool ShouldRender() { var render = !skipRender; skipRender = false; return render; }
    private void Hover(int row, int column) { hover = new Square(row, column); skipRender = selected is null; }
    private void Focused(int row, int column) { cursor = new(row, column); hover = cursor; }
    // The preview follows the pointer: once it leaves the board, no outline stays behind on the last square.
    private void LeaveBoard() { skipRender = selected is null || hover is null; hover = null; }

    private void PickPiece(int piece)
    {
        if (game.Solved || clearing) return;
        if (hint?.Piece is { } hinted && hinted != piece) ClearHint();
        selected = selected == piece ? null : piece;
        if (selected is not null) Play("pick");
        // A piece picked from the tray has no square yet; the last tapped square is not where it goes.
        hover = null;
        announcement = selected is null ? L["No piece picked."].Value : L["Piece {0} picked. Choose a square on the board.", piece + 1].Value;
    }

    private void CellClick(int row, int column)
    {
        if (game.Solved || clearing) return;
        cursor = new(row, column);
        if (selected is { } picked && HintedPlace(picked, cursor) is { } place) { Put(picked, place); return; }
        var owner = game.Owners()[row, column];
        if (owner >= 0 && owner != selected) { PickPiece(owner); return; }
        if (owner >= 0) { selected = null; announcement = L["No piece picked."].Value; return; }
        if (selected is not { } piece) { announcement = L["Pick a piece first, then a square."].Value; return; }
        if (game.Puzzle.Blocked.Contains(cursor)) { announcement = L["A barrier is on that square."].Value; return; }
        if (game.Puzzle.Rings.Contains(cursor)) { announcement = L["No piece goes on a ring. Put two dots next to it."].Value; return; }
        Put(piece, PlaceOn(piece, cursor).At);
    }

    // Where a piece lands on a square: held by its middle square if it fits that way, otherwise by the nearest of its other squares that does.
    private (Placement At, bool Fits) PlaceOn(int piece, Square at) => PlaceOn(game, piece, at);
    internal static (Placement At, bool Fits) PlaceOn(ShapesGame game, int piece, Square at)
    {
        var now = game[piece];
        var held = game.Puzzle.Pieces[piece].Held(now.Orientation);
        Placement By(Square cell) => now with { Row = at.Row - cell.Row, Column = at.Column - cell.Column };
        foreach (var cell in game.Puzzle.Pieces[piece].Oriented(now.Orientation).OrderBy(cell => Math.Abs(cell.Row - held.Row) + Math.Abs(cell.Column - held.Column)))
            if (game.Fits(piece, By(cell))) return (By(cell), true);
        return (By(held), false);
    }

    private void Put(int piece, Placement at)
    {
        var filled = FilledRings;
        if (!game.Place(piece, at, ActiveMs)) { announcement = L["Piece {0} does not fit there.", piece + 1].Value; Play("nofit"); return; }
        selected = null;
        ClearHint();
        reoriented = (-1, false, reoriented.Count);
        announcement = game.Full ? RingWaits : L["Piece {0} placed. {1} of {2} placed.", piece + 1, game.PlacedCount, game.Puzzle.Pieces.Count].Value;
        if (!game.Solved) Sound(FilledRings > filled ? "link" : "plop", game.PlacedCount);
        if (game.Full && !game.Solved) JS.PlayGameSound("missing", 260);
        Changed();
    }

    private void Reorient(bool flip)
    {
        if (game.Solved || clearing || selected is not { } piece) return;
        var filled = FilledRings;
        if (game[piece].OnBoard) ClearHint();
        var stayed = game.Reorient(piece, flip);
        if (!game.Solved) { if (FilledRings > filled) Sound("link"); else Play(!stayed ? "back" : flip ? "flip" : "turn"); }
        reoriented = (piece, flip, reoriented.Count + 1);
        announcement = !stayed ? L["Piece {0} did not fit after turning and went back to the tray.", piece + 1].Value
            : L[flip ? "Piece {0} flipped." : "Piece {0} turned.", piece + 1].Value;
        Changed();
    }

    private void TakeBack()
    {
        if (game.Solved || selected is not { } piece || !game[piece].OnBoard) return;
        game.Remove(piece);
        Play("back");
        ClearHint();
        reoriented = (-1, false, reoriented.Count);
        announcement = L["Piece {0} is back in the tray.", piece + 1].Value;
        Changed();
    }

    // Clearing sweeps the pieces off in a wave from the top-left corner, then they drop back into the tray (owner, 18 Dec 2026).
    private bool clearing;
    private HashSet<int> returning = [];
    private async Task ClearBoard()
    {
        if (game.Solved || game.PlacedCount == 0 || clearing) return;
        var placed = game.Puzzle.Pieces.Where(piece => game[piece.Id].OnBoard).Select(piece => piece.Id).ToList();
        var puzzle = game.Puzzle.Seed;
        selected = null; hover = null;
        ClearHint();
        Play("sweep");
        if (module is not null && await module.InvokeAsync<bool>("motionAllowed"))
        {
            clearing = true;
            StateHasChanged();
            await Task.Delay((game.Puzzle.Rows + game.Puzzle.Columns - 2) * 25 + 300);
            clearing = false;
            if (disposed || game.Puzzle.Seed != puzzle || game.Solved) return;
        }
        foreach (var piece in placed) game.Remove(piece);
        returning = [.. placed];
        Sound("tumble", placed.Count);
        announcement = L["Every piece is back in the tray."].Value;
        focusSelector = ".sh-piece";
        Changed();
        StateHasChanged();
        await Task.Delay(900);
        if (!disposed && returning.SetEquals(placed)) { returning = []; StateHasChanged(); }
    }

    private void Play(string name) => Sound("play", name);

    // A soft plop for a piece set down and recorded wood for the rest; a sound that cannot play is skipped.
    private void Sound(string name, int step = 0) => Sound(name, (object)step);
    private async void Sound(string name, object with)
    {
        if (module is null || disposed) return;
        try { await module.InvokeVoidAsync(name, with); }
        catch (Exception) { }
    }

    private void Changed()
    {
        if (game.Solved)
        {
            Pause();
            celebrate = true;
            Play(stats.Levels.FirstOrDefault(level => level.Level == game.Puzzle.Level)?.BestMs is { } best && game.Hints == 0 && game.ActiveMs < best ? "best" : "solved");
            selected = null;
            ShowFinished();
            _ = SubmitResultAsync();
            announcement = L["Solved in {0}.", Time(game.ActiveMs)].Value;
            focusSelector = "#sh-done-title";
        }
        if (FilledRings > 0) Preferences.Default.Set(RingsKnownKey, true);
        Save();
    }

    // Where the picked piece would go on the hovered or focused square, and whether it fits there.
    private (HashSet<Square> Cells, bool Fits, Square? Dot)? Preview()
    {
        if (selected is not { } piece || hover is not { } at || game.Solved || game.Puzzle.Blocked.Contains(at) || game.Puzzle.Rings.Contains(at)) return null;
        // Inside the place a hint shows, a tap goes there, so there is no other outline.
        if (HintedPlace(piece, at) is not null || game.Owners()[at.Row, at.Column] >= 0) return null;
        var (place, fits) = PlaceOn(piece, at);
        var covered = game.CellsOf(piece, place).Where(cell => cell.Row >= 0 && cell.Column >= 0 && cell.Row < game.Puzzle.Rows && cell.Column < game.Puzzle.Columns);
        return (covered.ToHashSet(), fits, fits ? game.DotOf(piece, place) : null);
    }

    internal static string PieceColour(int piece) => $"--piece:var(--fh-piece-{piece % 12})";

    private static string LevelName(ShapesLevel level) => level switch { ShapesLevel.Easy => "Easy", ShapesLevel.Medium => "Medium", _ => "Hard" };

    private static string Time(long ms)
    {
        var seconds = Math.Max(0, ms) / 1000;
        return seconds >= 3600 ? $"{seconds / 3600}:{seconds / 60 % 60:00}:{seconds % 60:00}" : $"{seconds / 60}:{seconds % 60:00}";
    }

    private static string Decimal(double value) => value.ToString("0.0", System.Globalization.CultureInfo.CurrentCulture);

    private void OpenNew() { Save(); newOpen = true; showNew = true; _ = CutPicturesAsync(); }

    // Today's three boards for the small pictures. They are cut away from the screen's thread, once a day.
    private ShapesPuzzle[] pictures = [];
    private DateOnly pictureDay;
    private async Task CutPicturesAsync()
    {
        var day = Today();
        if (pictures.Length > 0 && pictureDay == day) return;
        var cut = await Task.Run(() => Enum.GetValues<ShapesLevel>().Select(level => Shapes.Daily(day, level)).ToArray());
        if (disposed) return;
        (pictures, pictureDay) = (cut, day);
        StateHasChanged();
    }

    private IReadOnlyList<PuzzleChooser.Choice> TodayChoices() => [.. Enum.GetValues<ShapesLevel>().Select(level => new PuzzleChooser.Choice(LevelName(level), DailyNote(level),
        DailySolvedMs(level) is not null, false, pictureDay == Today() && pictures.FirstOrDefault(board => board.Level == level) is { } board ? Picture(Played(board)) : null, () => PlayDaily(level)))];
    private ShapesGame Played(ShapesPuzzle board) =>
        (results.FirstOrDefault(result => result.Seed == board.Seed) is { } result ? ShapesGame.FromResult(result, board) : null) ?? Load(board.Seed) ?? new(board, true);
    private Task StartFree(string level) => StartNew(Enum.Parse<ShapesLevel>(level));
    private void OpenHelp() => showHelp = true;
    private void OpenStats() { Recompute(); statsOpen = true; showStats = true; }

    private Task PlayDaily(ShapesLevel level) => Start(Shapes.Daily(Today(), level), true);

    // Every day has an easy, a medium and a hard board for the family (owner, 21 Dec 2026). The screen opens on the first
    // one not solved yet, starting with the weekday's level (easy early in the week, hard at the weekend).
    private bool IsToday(string seed) => Shapes.TryParseDaily(seed, out var day) && day == Today();
    private ShapesLevel NextDailyLevel()
    {
        var featured = Shapes.DailyLevel(Today());
        return Enum.GetValues<ShapesLevel>().OrderBy(level => level == featured ? -1 : (int)level).FirstOrDefault(level => DailySolvedMs(level) is null, featured);
    }
    private long? DailySolvedMs(ShapesLevel level)
    {
        var seed = Shapes.DailySeed(Today(), level.ToString());
        return results.FirstOrDefault(result => result.Seed == seed)?.ActiveMs ?? (Load(seed) is { Solved: true } saved ? saved.ActiveMs : null);
    }
    private string DailyNote(ShapesLevel level)
    {
        var seed = Shapes.DailySeed(Today(), level.ToString());
        if (game.Puzzle.Seed == seed && !game.Solved && game.ActiveMs >= 1000) return L["{0} so far", Time(game.ActiveMs)].Value;
        return DailySolvedMs(level) is { } ms ? L["Solved in {0}", Time(ms)].Value
            : Load(seed) is { ActiveMs: >= 1000 } saved ? L["{0} so far", Time(saved.ActiveMs)].Value : L["Not started"].Value;
    }
    private Task StartNew(ShapesLevel level) => Start(Shapes.Generate(Shapes.NewSeed(level), level), false);

    private async Task Start(ShapesPuzzle puzzle, bool daily)
    {
        Pause();
        Save();
        Begin(puzzle, daily);
        Play("newboard");
        Resume();
        announcement = daily && PastDay(puzzle.Seed) is { } past ? DayName(past)
            : SharedFrom is { } from ? SharedText.Puzzle(L, from) + ", " + L[LevelName(puzzle.Level)].Value
            : L[daily ? "Today's puzzle, {0}" : "New puzzle, {0}", L[LevelName(puzzle.Level)].Value].Value;
        _ = LoadSolvesAsync();
        StateHasChanged();
        await Task.Yield();
        if (module is null) return;
        try { await module.InvokeVoidAsync("closeDialog", chooser.Dialog, surface, game.Solved ? "#sh-done-title" : ".sh-piece"); }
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
            catch (Exception error) when (error is JSException or JSDisconnectedException) { }
        }
        receiver?.Dispose();
    }
}
