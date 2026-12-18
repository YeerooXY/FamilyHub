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

    private static readonly TimeZoneInfo Budapest = FindBudapest();
    private ElementReference surface, newDialog, helpDialog, statsDialog;
    private IJSObjectReference? module;
    private DotNetObjectReference<ShapesView>? receiver;
    private bool disposed, celebrate, newOpen, showNew, showHelp, showStats, focusBoard;
    private ShapesGame game = new(Shapes.Daily(Today()), true);
    private int? selected;
    private Square cursor;
    private Square? hover;
    private string announcement = "";
    private string? focusSelector;
    private long runningSince = -1;

    private string Key(string seed) => $"shapes-{Session.User}-{seed}";
    private string CurrentKey => $"shapes-{Session.User}-current";

    protected override void OnInitialized()
    {
        var current = Preferences.Default.Get(CurrentKey, "");
        if (Load(current) is { } saved && (!saved.Daily || saved.Puzzle.Seed == Shapes.DailySeed(Today()))) Use(saved);
        else Begin(Shapes.Daily(Today()), true);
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
                if (await module.InvokeAsync<bool>("isVisible")) Resume();
                _ = LoadResultsAsync();
            }
            catch (Exception error) when (error is JSException or JSDisconnectedException or TaskCanceledException) { return; }
        }
        if (module is null) return;
        try
        {
            if (showNew) { showNew = false; await module.InvokeVoidAsync("open", newDialog, "sh-new-open"); }
            if (showHelp) { showHelp = false; await module.InvokeVoidAsync("open", helpDialog, "sh-help-open"); }
            if (showStats) { showStats = false; await module.InvokeVoidAsync("open", statsDialog, "sh-stats-open"); }
            if (focusBoard) { focusBoard = false; await module.InvokeVoidAsync("focusCell", surface, cursor.Row, cursor.Column); }
            if (focusSelector is { } target) { focusSelector = null; await module.InvokeVoidAsync("focus", surface, target); }
        }
        catch (Exception error) when (error is JSException or JSDisconnectedException) { }
    }

    private static DateOnly Today() => DateOnly.FromDateTime(TimeZoneInfo.ConvertTime(DateTimeOffset.UtcNow, Budapest).DateTime);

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
        Remember();
    }

    private void Begin(ShapesPuzzle puzzle, bool daily)
    {
        Use(Load(puzzle.Seed) is { } saved && saved.Daily == daily ? saved : new ShapesGame(puzzle, daily));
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
    private void Resume() { if (!game.Solved && runningSince < 0) runningSince = Environment.TickCount64; }
    private void Pause() { game.ActiveMs = ActiveMs; runningSince = -1; }

    [JSInvokable]
    public Task Visible(bool visible) => InvokeAsync(() =>
    {
        if (disposed) return;
        if (visible) Resume();
        else { Pause(); Save(); }
    });

    // Keys the board does not get from its buttons: arrows, R, F and Delete.
    [JSInvokable]
    public Task OnKey(string key, bool fromBoard) => InvokeAsync(() =>
    {
        if (disposed || game.Solved) return;
        var (rows, columns) = (game.Puzzle.Rows, game.Puzzle.Columns);
        // On a placed piece, R, F and Delete act on that piece.
        if (fromBoard && !key.StartsWith("Arrow", StringComparison.Ordinal) && game.Owners()[cursor.Row, cursor.Column] is >= 0 and var owner) selected = owner;
        switch (key)
        {
            case "ArrowUp": cursor = cursor with { Row = (cursor.Row + rows - 1) % rows }; break;
            case "ArrowDown": cursor = cursor with { Row = (cursor.Row + 1) % rows }; break;
            case "ArrowLeft": cursor = cursor with { Column = (cursor.Column + columns - 1) % columns }; break;
            case "ArrowRight": cursor = cursor with { Column = (cursor.Column + 1) % columns }; break;
            case "r" or "R": Reorient(false); break;
            case "f" or "F": Reorient(true); break;
            case "Delete" or "Backspace": TakeBack(); break;
        }
        if (key.StartsWith("Arrow", StringComparison.Ordinal)) { hover = cursor; focusBoard = true; }
        else focusBoard = fromBoard;
        StateHasChanged();
    });

    // A piece dragged onto the board: its top-left corner goes to that cell. Dropped outside, a placed piece goes back.
    [JSInvokable]
    public Task Drop(int piece, int row, int column, bool onBoard) => InvokeAsync(() =>
    {
        if (disposed || game.Solved || piece < 0 || piece >= game.Puzzle.Pieces.Count) return;
        selected = piece;
        if (!onBoard) { TakeBack(); StateHasChanged(); return; }
        Put(piece, game[piece] with { Row = row, Column = column });
        StateHasChanged();
    });

    // Hovering only changes the drop preview, so with no piece picked there is nothing to redraw.
    private bool skipRender;
    protected override bool ShouldRender() { var render = !skipRender; skipRender = false; return render; }
    private void Hover(int row, int column) { hover = new Square(row, column); skipRender = selected is null; }
    private void Focused(int row, int column) { cursor = new(row, column); hover = cursor; }
    // The preview follows the pointer: once it leaves the board, no outline stays behind on the last square.
    private void LeaveBoard() { skipRender = selected is null || hover is null; hover = null; }

    // Grooves and rounded corners where a placed piece meets the edge or another piece.
    private string Edges(int[,] owners, int row, int column)
    {
        var owner = owners[row, column];
        if (owner < 0) return "";
        bool Other(int r, int c) => r < 0 || c < 0 || r >= game.Puzzle.Rows || c >= game.Puzzle.Columns || owners[r, c] != owner;
        return (Other(row - 1, column) ? "sh-et " : "") + (Other(row, column + 1) ? "sh-er " : "") + (Other(row + 1, column) ? "sh-eb " : "") + (Other(row, column - 1) ? "sh-el" : "");
    }

    private void PickPiece(int piece)
    {
        if (game.Solved || clearing) return;
        selected = selected == piece ? null : piece;
        // A piece picked from the tray has no square yet; the last tapped square is not where it goes.
        hover = null;
        announcement = selected is null ? L["No piece picked."].Value : L["Piece {0} picked. Choose a square on the board.", piece + 1].Value;
    }

    private void CellClick(int row, int column)
    {
        if (game.Solved || clearing) return;
        cursor = new(row, column);
        var owner = game.Owners()[row, column];
        if (owner >= 0 && owner != selected) { PickPiece(owner); return; }
        if (owner >= 0) { selected = null; announcement = L["No piece picked."].Value; return; }
        if (selected is not { } piece) { announcement = L["Pick a piece first, then a square."].Value; return; }
        // The picked piece covers the chosen square with its first square if it can, or with any other square that fits.
        var cells = game.Puzzle.Pieces[piece].Oriented(game[piece].Orientation);
        foreach (var cell in cells)
        {
            var at = game[piece] with { Row = row - cell.Row, Column = column - cell.Column };
            if (game.Fits(piece, at)) { Put(piece, at); return; }
        }
        announcement = L["Piece {0} does not fit there.", piece + 1].Value;
    }

    private void Put(int piece, Placement at)
    {
        if (!game.Place(piece, at.Row, at.Column)) { announcement = L["Piece {0} does not fit there.", piece + 1].Value; return; }
        selected = null;
        announcement = L["Piece {0} placed. {1} of {2} placed.", piece + 1, game.PlacedCount, game.Puzzle.Pieces.Count].Value;
        Changed();
    }

    private void Reorient(bool flip)
    {
        if (game.Solved || selected is not { } piece) return;
        var stayed = game.Reorient(piece, flip);
        announcement = !stayed ? L["Piece {0} did not fit after turning and went back to the tray.", piece + 1].Value
            : L[flip ? "Piece {0} flipped." : "Piece {0} turned.", piece + 1].Value;
        Changed();
    }

    private void TakeBack()
    {
        if (game.Solved || selected is not { } piece || !game[piece].OnBoard) return;
        game.Remove(piece);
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
        announcement = L["Every piece is back in the tray."].Value;
        focusSelector = ".sh-piece";
        Changed();
        StateHasChanged();
        await Task.Delay(900);
        if (!disposed && returning.SetEquals(placed)) { returning = []; StateHasChanged(); }
    }

    private void Changed()
    {
        if (game.Solved)
        {
            Pause();
            celebrate = true;
            selected = null;
            _ = SubmitResultAsync();
            announcement = L["Solved in {0}.", Time(game.ActiveMs)].Value;
            focusSelector = "#sh-done-title";
        }
        Save();
    }

    // Where the picked piece would go on the hovered or focused square, and whether it fits there.
    private (HashSet<Square> Cells, bool Fits)? Preview()
    {
        if (selected is not { } piece || hover is not { } at || game.Solved || game.Owners()[at.Row, at.Column] >= 0) return null;
        var cells = game.Puzzle.Pieces[piece].Oriented(game[piece].Orientation);
        var place = cells.Select(cell => game[piece] with { Row = at.Row - cell.Row, Column = at.Column - cell.Column })
            .FirstOrDefault(option => game.Fits(piece, option), game[piece] with { Row = at.Row - cells[0].Row, Column = at.Column - cells[0].Column });
        var covered = game.CellsOf(piece, place).Where(cell => cell.Row >= 0 && cell.Column >= 0 && cell.Row < game.Puzzle.Rows && cell.Column < game.Puzzle.Columns);
        return (covered.ToHashSet(), game.Fits(piece, place));
    }

    private static string PieceColour(int piece) => $"--piece:var(--fh-piece-{piece % 12})";

    private string CellLabel(int row, int column, int owner)
    {
        var place = L["Row {0}, column {1}", row + 1, column + 1].Value;
        return owner >= 0 ? L["{0}: piece {1}", place, owner + 1].Value : L["{0}: empty", place].Value;
    }

    private string PieceLabel(int piece, IReadOnlyList<Square> cells) =>
        L["Piece {0}: {1} squares, {2} wide and {3} tall", piece + 1, cells.Count, cells.Max(cell => cell.Column) + 1, cells.Max(cell => cell.Row) + 1].Value;

    private static string LevelName(ShapesLevel level) => level switch { ShapesLevel.Easy => "Easy", ShapesLevel.Medium => "Medium", _ => "Hard" };

    private static string Time(long ms)
    {
        var seconds = Math.Max(0, ms) / 1000;
        return seconds >= 3600 ? $"{seconds / 3600}:{seconds / 60 % 60:00}:{seconds % 60:00}" : $"{seconds / 60}:{seconds % 60:00}";
    }

    private static string Decimal(double value) => value.ToString("0.0", System.Globalization.CultureInfo.CurrentCulture);

    private void OpenNew() { newOpen = true; showNew = true; }
    private void OpenHelp() => showHelp = true;
    private void OpenStats() { Recompute(); statsOpen = true; showStats = true; }

    private Task PlayDaily() => Start(Shapes.Daily(Today()), true);
    private Task StartNew(ShapesLevel level) => Start(Shapes.Generate(Guid.NewGuid().ToString("N")[..16], level), false);

    private async Task Start(ShapesPuzzle puzzle, bool daily)
    {
        Pause();
        Save();
        Begin(puzzle, daily);
        Resume();
        announcement = L[daily ? "Today's puzzle, {0}" : "New puzzle, {0}", L[LevelName(puzzle.Level)].Value].Value;
        StateHasChanged();
        await Task.Yield();
        if (module is null) return;
        try { await module.InvokeVoidAsync("closeDialog", newDialog, surface, game.Solved ? "#sh-done-title" : ".sh-piece"); }
        catch (Exception error) when (error is JSException or JSDisconnectedException) { }
    }

    public async ValueTask DisposeAsync()
    {
        if (disposed) return;
        disposed = true;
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
