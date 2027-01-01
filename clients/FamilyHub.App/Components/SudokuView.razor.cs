using System.Text.Json;
using FamilyHub.App.Services;
using FamilyHub.Client.Core;
using Microsoft.AspNetCore.Components;
using Microsoft.JSInterop;

namespace FamilyHub.App.Components;

// One Sudoku on the device: today's family puzzle or a new one at a chosen level. Every move is saved on the device,
// so leaving the screen or closing the app keeps the game.
public partial class SudokuView : IAsyncDisposable
{
    [Inject] private MusicSession Session { get; set; } = default!;
    [Inject] private IJSRuntime JS { get; set; } = default!;
    [Inject] private TimeProvider Clock { get; set; } = default!;

    private sealed record Saved(string Seed, string Level, bool Daily, string Values, int[] Notes, long ActiveMs, bool Solved,
        int Moves = 0, int Mistakes = 0, int Undos = 0, int NoteToggles = 0, string UnitOrder = "", List<Checkpoint>? Checkpoints = null, long? Before = null,
        Dictionary<int, int[]>? Covered = null);
    private sealed record Move(int Cell, char Value, int Notes);

    private static readonly TimeZoneInfo Budapest = FindBudapest();
    private ElementReference surface, helpDialog;
    private PuzzleChooser chooser = null!;
    private GameTrainingView? lessons;
    private TrainingProgress progress = null!;
    private IJSObjectReference? module;
    private DotNetObjectReference<SudokuView>? receiver;
    private bool disposed, noteMode, unsureMode, celebrate, newOpen, showNew, showHelp, focusGrid;
    private SudokuPuzzle puzzle = null!;
    private bool daily = true;
    private char[] values = new char[Sudoku.Cells];
    private int[] notes = new int[Sudoku.Cells];
    private readonly Stack<List<Move>> undo = new();
    private SudokuCovered covered = new();
    private int selected = 40;
    private char lit = '0'; // the number touched last
    private long activeMs;
    private readonly PuzzleClock playClock = new();
    private bool solved;
    private DateOnly openedOn;
    private string announcement = "";
    private readonly CancellationTokenSource lifetime = new();

    private bool[] conflicts = new bool[Sudoku.Cells];
    private string Key(string seed) => $"sudoku-{Session.User}-{seed}";
    private string CurrentKey => $"sudoku-{Session.User}-current";

    protected override void OnInitialized()
    {
        shares = new(Session, "sudoku");
        progress = new(Session, "sudoku");
        var current = Preferences.Default.Get(CurrentKey, "");
        if (RestoreTogether()) { }
        else if (Load(current) is { } saved && (!saved.Daily || IsToday(saved.Seed) || !saved.Solved && DailyBoard.Stays(saved.Seed, saved.Moves > 0, Today()))) Restore(saved);
        else StartDaily();
        Session.UiActiveChanged += NativeVisibilityChanged;
    }

    protected override async Task OnAfterRenderAsync(bool firstRender)
    {
        if (disposed) return;
        if (firstRender)
        {
            try
            {
                module = await JS.InvokeAsync<IJSObjectReference>("import", "./sudoku.js");
                receiver = DotNetObjectReference.Create(this);
                await module.InvokeVoidAsync("bind", surface, receiver);
                playClock.Visible = await module.InvokeAsync<bool>("isVisible");
                if (playClock.Visible) { RefreshDay(); Resume(); }
                _ = WatchDayAsync();
                _ = LoadResultsAsync();
                WatchShared();
                FollowTogether();
                await TakeInviteAsync();
                await TakeSharedAsync();
            }
            catch (Exception error) when (error is JSException or JSDisconnectedException or TaskCanceledException) { return; }
        }
        if (module is null) return;
        try
        {
            if (showNew) { showNew = false; await module.InvokeVoidAsync("open", chooser.Dialog, "sd-new-open"); }
            if (showHelp) { showHelp = false; await module.InvokeVoidAsync("open", helpDialog, "sd-help-open"); }
            if (showStats) { showStats = false; await module.InvokeVoidAsync("open", statsDialog, "sd-stats-open"); }
            if (showTogether) { showTogether = false; await module.InvokeVoidAsync("open", togetherDialog!.Dialog, "sd-together-open"); }
            await ShowGoldAsync();
            if (focusGrid) { focusGrid = false; await module.InvokeVoidAsync("focusCell", surface, selected, true); }
        }
        catch (Exception error) when (error is JSException or JSDisconnectedException) { }
    }

    private DateOnly Today() => DateOnly.FromDateTime(TimeZoneInfo.ConvertTime(Clock.GetUtcNow(), Budapest).DateTime);

    // The screen stays open in the background, so a daily or finished game left from yesterday moves on to the new
    // day's puzzle at midnight and when the app comes back, keeping the family on one grid. A game in progress stays.
    private async Task WatchDayAsync()
    {
        try
        {
            while (!disposed)
            {
                var now = Clock.GetUtcNow();
                var midnight = TimeZoneInfo.ConvertTimeToUtc(Today().AddDays(1).ToDateTime(TimeOnly.MinValue), Budapest);
                var watchedDay = Today();
                var untilMidnight = midnight - now.UtcDateTime + TimeSpan.FromMilliseconds(100);
                await Task.Delay(TimeSpan.FromMilliseconds(Math.Clamp(untilMidnight.TotalMilliseconds, 1, 30000)), Clock, lifetime.Token);
                await InvokeAsync(() =>
                {
                    if (disposed) return;
                    if (playClock.Running) Save();
                    if (watchedDay != Today()) { RefreshDay(); StateHasChanged(); }
                });
            }
        }
        catch (OperationCanceledException) when (disposed) { }
    }

    private bool PastInProgress => daily && !solved && !IsToday(puzzle.Seed) && DailyBoard.Stays(openedOn, play.Moves > 0 || HasEntries, Today());
    private DateOnly? PastDay => daily && Shapes.TryParseDaily(puzzle.Seed, out var day) && day != Today() ? day : null;
    private string DayName(DateOnly day) => day.ToString(Language.Hungarian ? "MMM d." : "ddd d MMM", Language.Culture);

    private bool RefreshDay()
    {
        if (disposed || together is not null || (!daily && !solved) || IsToday(puzzle.Seed) || PastInProgress) return false;
        Pause(); Save();
        StartDaily();
        Recompute();
        Resume();
        celebrate = false;
        announcement = L["Today's puzzle, {0}", L[LevelName(puzzle.Level)].Value].Value;
        return true;
    }

    private static TimeZoneInfo FindBudapest()
    {
        try { return TimeZoneInfo.FindSystemTimeZoneById("Europe/Budapest"); }
        catch (Exception error) when (error is TimeZoneNotFoundException or InvalidTimeZoneException) { return TimeZoneInfo.Local; }
    }

    private Saved? Load(string seed)
    {
        if (seed.Length == 0) return null;
        try
        {
            var saved = JsonSerializer.Deserialize<Saved>(Preferences.Default.Get(Key(seed), ""));
            return saved is { Values.Length: Sudoku.Cells, Notes.Length: Sudoku.Cells } && Enum.TryParse<SudokuLevel>(saved.Level, out _) ? saved : null;
        }
        catch (JsonException) { return null; }
    }

    private void Restore(Saved saved)
    {
        LeaveTogether();
        var level = Enum.Parse<SudokuLevel>(saved.Level);
        puzzle = Sudoku.FromSeed(saved.Seed, level);
        daily = saved.Daily;
        openedOn = Today();
        values = saved.Values.ToCharArray();
        // A saved game never changes a given, even if the save was edited.
        for (var cell = 0; cell < Sudoku.Cells; cell++) if (puzzle.Givens[cell] != '0') values[cell] = puzzle.Givens[cell];
        notes = saved.Notes;
        activeMs = saved.ActiveMs;
        play = SudokuPlay.Restore(saved.Moves, saved.Mistakes, saved.Undos, saved.NoteToggles, saved.UnitOrder);
        solved = saved.Solved && Sudoku.IsSolved(new string(values), puzzle.Solution);
        checkpoints = Kept(saved.Checkpoints);
        covered = new(saved.Covered);
        before = saved.Before;
        undo.Clear();
        conflicts = Sudoku.Conflicts(values);
        selected = FirstEmpty();
    }

    private void StartDaily() => Begin(Sudoku.Daily(Today(), NextDailyLevel()), true);

    // Every day has an easy, a medium and a hard puzzle for the family (owner, 21 Dec 2026). The screen opens on the first
    // one not solved yet, starting with the weekday's level (easy early in the week, hard at the weekend).
    private bool IsToday(string seed) => Shapes.TryParseDaily(seed, out var day) && day == Today();
    private SudokuLevel NextDailyLevel()
    {
        var featured = Sudoku.DailyLevel(Today());
        return Enum.GetValues<SudokuLevel>().OrderBy(level => level == featured ? -1 : (int)level).FirstOrDefault(level => DailySolvedMs(level) is null, featured);
    }
    private long? DailySolvedMs(SudokuLevel level)
    {
        var seed = Shapes.DailySeed(Today(), level.ToString());
        return results.FirstOrDefault(result => result.Seed == seed)?.ActiveMs ?? (Load(seed) is { Solved: true } saved ? saved.ActiveMs : null);
    }
    private string DailyNote(SudokuLevel level)
    {
        var seed = Shapes.DailySeed(Today(), level.ToString());
        if (puzzle.Seed == seed && !solved && ActiveMs >= 1000) return L["{0} so far", Time(ActiveMs)].Value;
        return DailySolvedMs(level) is { } ms ? L["Solved in {0}", Time(ms)].Value
            : Load(seed) is { ActiveMs: >= 1000 } saved ? L["{0} so far", Time(saved.ActiveMs)].Value : L["Not started"].Value;
    }

    private void Begin(SudokuPuzzle next, bool isDaily)
    {
        if (Load(next.Seed) is { } saved && saved.Daily == isDaily) { Restore(saved); Remember(); return; }
        LeaveTogether();
        puzzle = next;
        daily = isDaily;
        openedOn = Today();
        values = next.Givens.ToCharArray();
        notes = new int[Sudoku.Cells];
        activeMs = 0;
        play = new();
        solved = false;
        before = null;
        checkpoints = [];
        covered = new();
        undo.Clear();
        conflicts = new bool[Sudoku.Cells];
        selected = FirstEmpty();
        Save();
    }

    private int FirstEmpty() => Math.Max(0, Array.IndexOf(values, '0'));

    private void Remember() => Preferences.Default.Set(CurrentKey, puzzle.Seed);

    private void Save()
    {
        if (together is not null) { KeepTogether(); return; }
        Remember();
        Preferences.Default.Set(Key(puzzle.Seed), JsonSerializer.Serialize(new Saved(puzzle.Seed, puzzle.Level.ToString(), daily,
            new string(values), notes, ActiveMs, solved, play.Moves, play.Mistakes, play.Undos, play.NoteToggles, play.UnitOrder, checkpoints, before, covered.Kept)));
        RememberUnfinished();
    }

    // Time counts only while the screen is open and visible.
    private long ActiveMs => playClock.Elapsed(activeMs, Environment.TickCount64);
    private void Resume() => playClock.Resume(Session.UiActive && lessons?.IsOpen != true, solved, Environment.TickCount64);
    private void Pause() => activeMs = playClock.Pause(activeMs, Environment.TickCount64);
    private void NativeVisibilityChanged() => _ = InvokeAsync(() =>
    {
        if (disposed) return;
        if (Session.UiActive) Resume();
        else { Pause(); Save(); }
    });

    [JSInvokable]
    public Task Visible(bool visible) => InvokeAsync(() =>
    {
        if (disposed) return;
        playClock.Visible = visible;
        if (visible) { RefreshDay(); StateHasChanged(); Resume(); }
        else { Pause(); Save(); }
    });

    [JSInvokable]
    public Task Key(string key, bool fromGrid) => InvokeAsync(() =>
    {
        if (disposed) return;
        switch (key)
        {
            case "ArrowUp": Select(selected - 9 >= 0 ? selected - 9 : selected + 72); break;
            case "ArrowDown": Select(selected + 9 < Sudoku.Cells ? selected + 9 : selected - 72); break;
            case "ArrowLeft": Select(selected % 9 == 0 ? selected + 8 : selected - 1); break;
            case "ArrowRight": Select(selected % 9 == 8 ? selected - 8 : selected + 1); break;
            case "Backspace" or "Delete" or "0": Erase(); break;
            case "Undo": Undo(); break;
            case "n" or "N": ToolNotes(); break;
            case "u" or "U": ToolUnsure(); break;
            case "c" or "C": ToggleCheckpoint(); break;
            case "b" or "B": GoBack(); break;
            default: if (key is [>= '1' and <= '9']) Enter(key[0]); break;
        }
        focusGrid = fromGrid || key.StartsWith("Arrow", StringComparison.Ordinal);
        StateHasChanged();
    });

    private void Select(int cell)
    {
        selected = cell;
        if (values[cell] != '0') lit = values[cell];
        announcement = "";
    }

    // The number that lights up on the whole board. While notes are written it stays lit on empty squares too.
    private char Highlighted => values[selected] != '0' ? values[selected] : noteMode ? lit : '0';

    private bool Locked(int cell) => solved || puzzle.Givens[cell] != '0';

    private void Enter(char digit)
    {
        if (Locked(selected)) return;
        var bit = 1 << (digit - '0');
        if (noteMode)
        {
            if (values[selected] != '0') return;
            lit = digit;
            play.NoteToggled();
            Apply([new(selected, '0', notes[selected] ^ bit)]);
            return;
        }
        lit = digit;
        var mark = unsureMode ? Sudoku.Unsure : 0;
        if (values[selected] == digit)
        {
            // The same number again, with the other pen: now sure of it, or not any more.
            if (notes[selected] == mark) return;
            LeaveCheckpoint(selected);
            Write([new(selected, digit, mark)]);
            Sound("write");
            Changed();
            return;
        }
        // Placing a digit clears that digit from the notes of every cell it now rules out.
        Apply(Moves(covered.Write(values, notes, selected, digit, mark)));
    }

    private void Erase()
    {
        if (Locked(selected) || values[selected] == '0' && notes[selected] == 0) return;
        // A number gives back the notes it covered; a second press takes those away (owner, 1 Jan 2027).
        Apply(Moves(covered.Erase(values, notes, selected)), "erase");
    }

    private static List<Move> Moves(List<(int Cell, char Value, int Notes)> changes) => [.. changes.Select(change => new Move(change.Cell, change.Value, change.Notes))];

    private bool CanUndo => together?.CanUndo ?? undo.Count > 0;
    private bool HasEntries => notes.Any(marks => marks != 0) || !values.AsSpan().SequenceEqual(puzzle.Givens);

    // Empties the whole board as one move, so a single Undo brings it back. The clock and the counts go on.
    private void ClearBoard()
    {
        if (solved || !HasEntries) return;
        Apply(Enumerable.Range(0, Sudoku.Cells).Where(cell => !Locked(cell) && (values[cell] != '0' || notes[cell] != 0))
            .OrderBy(cell => cell != selected).Select(cell => new Move(cell, '0', 0)).ToList(), "wipe");
        announcement = L["Board cleared. Undo brings it back."].Value;
    }

    private void Apply(List<Move> moves, string? sound = null)
    {
        var notesBefore = notes[moves[0].Cell];
        LeaveCheckpoint(moves[0].Cell);
        Write(moves);
        Sound(sound ?? (moves[0].Value != '0' ? "write" : (moves[0].Notes & ~notesBefore) != 0 ? "note" : "erase"));
        if (moves[0].Value != '0') play.Placed(values, moves[0].Cell, Sudoku.Conflicts(values)[moves[0].Cell]);
        Changed();
        if (moves[0].Value != '0' && !solved) AfterNumber(moves[0].Cell);
    }

    // Changes the board as one step for Undo.
    private void Write(List<Move> moves)
    {
        if (together is not null) { WriteTogether(moves); return; }
        undo.Push(moves.Select(move => new Move(move.Cell, values[move.Cell], notes[move.Cell])).ToList());
        foreach (var move in moves) { values[move.Cell] = move.Value; notes[move.Cell] = move.Notes; }
    }

    private void Undo()
    {
        if (together is not null) { if (!TogetherUndo()) return; }
        else
        {
            if (solved || !undo.TryPop(out var moves)) return;
            play.Undone();
            foreach (var move in moves) { values[move.Cell] = move.Value; notes[move.Cell] = move.Notes; }
            selected = moves[0].Cell;
        }
        Sound("undo");
        announcement = L["Move undone"].Value;
        Changed();
    }

    private void Changed()
    {
        conflicts = Sudoku.Conflicts(values);
        // A shared board is finished when the server says so, for everyone at once.
        if (together is null && Sudoku.IsSolved(new string(values), puzzle.Solution)) Finished();
        else if (values[selected] != '0' && conflicts[selected]) announcement = L["This number repeats in its row, column or box."].Value;
        Save();
    }

    private void Sound(string name, int after = 0) => JS.PlayGameSound(name, after);

    // What a number did, right after the pencil: it repeats, it filled a row, column or box (better for two at once,
    // best for all three), or its nine are all placed. A number that is possible sounds the same as the right one: silence
    // would tell that a guess is wrong (owner, 1 Jan 2027).
    private void AfterNumber(int cell)
    {
        if (conflicts[cell]) { Sound("wrong", 150); return; }
        if (Sudoku.FilledAround(values, cell) is > 0 and var filled) Sound("line" + filled, 140);
        else if (Remaining(values[cell]) == 0 && !Enumerable.Range(0, Sudoku.Cells).Any(at => values[at] == values[cell] && conflicts[at])) Sound("nine", 220);
    }

    private int Remaining(char digit) => 9 - values.Count(value => value == digit);

    // Best times per level, kept on the device.
    private string BestKey(SudokuLevel level) => $"sudoku-{Session.User}-best-{level}";
    private long? Best(SudokuLevel level) => Preferences.Default.Get(BestKey(level), 0L) is > 0 and var best ? best : null;
    private void RecordBest()
    {
        if (Best(puzzle.Level) is not { } best || activeMs < best) Preferences.Default.Set(BestKey(puzzle.Level), activeMs);
    }

    private static string Time(long ms)
    {
        var seconds = Math.Max(0, ms) / 1000;
        return seconds >= 3600 ? $"{seconds / 3600}:{seconds / 60 % 60:00}:{seconds % 60:00}" : $"{seconds / 60}:{seconds % 60:00}";
    }

    private void OpenNew() { Save(); unfinished = Unfinished(); newOpen = true; showNew = true; _ = CutPicturesAsync(); }

    // Today's three puzzles for the small pictures. They are made away from the screen's thread, once a day.
    private SudokuPuzzle[] pictures = [];
    private DateOnly pictureDay;
    private async Task CutPicturesAsync()
    {
        var day = Today();
        if (pictures.Length > 0 && pictureDay == day) return;
        var cut = await Task.Run(() => Enum.GetValues<SudokuLevel>().Select(level => Sudoku.Daily(day, level)).ToArray());
        if (disposed) return;
        (pictures, pictureDay) = (cut, day);
        StateHasChanged();
    }

    private IReadOnlyList<PuzzleChooser.Choice> TodayChoices() => [.. Enum.GetValues<SudokuLevel>().Select(level => new PuzzleChooser.Choice(LevelName(level), DailyNote(level),
        DailySolvedMs(level) is not null, false, pictureDay == Today() && pictures.FirstOrDefault(made => made.Level == level) is { } made
            ? Picture(DailySolvedMs(level) is not null ? made.Solution : Load(made.Seed)?.Values ?? made.Givens) : null, () => PlayDaily(level)))];
    private Task StartFree(string level) => StartNew(Enum.Parse<SudokuLevel>(level));
    private void OpenHelp() => showHelp = true;

    private async Task StartNew(SudokuLevel level)
    {
        Pause(); Save();
        Begin(Sudoku.Generate(Guid.NewGuid().ToString("N"), level), false);
        await Started();
    }

    private async Task PlayDaily(SudokuLevel level)
    {
        Pause(); Save();
        Begin(Sudoku.Daily(Today(), level), true);
        Remember();
        await Started();
    }

    private async Task Started(string? message = null)
    {
        celebrate = false;
        noteMode = unsureMode = false;
        lit = '0';
        Sound("newboard");
        Resume();
        announcement = SharedFrom is { } from ? SharedText.Puzzle(L, from) + ", " + L[LevelName(puzzle.Level)].Value
            : message is null && PastDay is { } past ? DayName(past)
            : L[message ?? (daily ? "Today's puzzle, {0}" : "New puzzle, {0}"), L[LevelName(puzzle.Level)].Value].Value;
        StateHasChanged();
        await Task.Yield();
        if (module is null) return;
        try { await module.InvokeVoidAsync("closeDialog", togetherOpen ? togetherDialog!.Dialog : chooser.Dialog, surface, selected); }
        catch (Exception error) when (error is JSException or JSDisconnectedException) { }
    }

    private static string LevelName(SudokuLevel level) => level switch { SudokuLevel.Easy => "Easy", SudokuLevel.Medium => "Medium", SudokuLevel.Hard => "Hard", _ => "Impossible" };

    public async ValueTask DisposeAsync()
    {
        if (disposed) return;
        disposed = true;
        if (full) _ = FillScreen(false);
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
