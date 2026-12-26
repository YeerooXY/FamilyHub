using FamilyHub.App.Services;
using FamilyHub.Client.Core;
using Microsoft.AspNetCore.Components;
using Microsoft.JSInterop;

namespace FamilyHub.App.Components;

public partial class GameTrainingView : IAsyncDisposable
{
    [Inject] private IJSRuntime JS { get; set; } = default!;
    [Parameter, EditorRequired] public string Game { get; set; } = "";
    [Parameter, EditorRequired] public string Prefix { get; set; } = "";
    [Parameter, EditorRequired] public TrainingProgress Progress { get; set; } = default!;
    /// <summary>A lesson opened: the game under it stops its clock.</summary>
    [Parameter] public EventCallback Opened { get; set; }
    [Parameter] public EventCallback Closed { get; set; }

    private ElementReference dialog, surface;
    private IJSObjectReference? module;
    private SudokuLessonBoard? sudoku;
    private ToppleLessonBoard? topple;
    private ShapesLessonBoard? shapes;
    private TrainingStrategy? strategy;
    private int board;
    private bool done, open, disposed, focusBoard;
    private string note = "";
    private string? focusId, theme;

    private TrainingStrategy? Following => GameTraining.For(Game).SkipWhile(other => other != strategy).Skip(1).FirstOrDefault();

    public bool IsOpen => open;

    public async Task OpenAsync(TrainingStrategy chosen)
    {
        try
        {
            module ??= await JS.InvokeAsync<IJSObjectReference>("import", "./training.js");
            // Known before the page is drawn, so it never shows the other colours first.
            theme = await module.InvokeAsync<string?>("theme");
            if (open || disposed) return;
            Begin(chosen, 0);
            open = true;
            StateHasChanged();
            await Opened.InvokeAsync();
            await module.InvokeVoidAsync("open", dialog, $"{Prefix}-train-{chosen.Id}");
        }
        catch (Exception error) when (error is JSException or JSDisconnectedException or TaskCanceledException) { }
    }

    private void Begin(TrainingStrategy next, int number)
    {
        (strategy, board, done) = (next, number, false);
        // The first board says the rule at once and shows the way; the others only ask.
        note = number == 0 ? Rule(next, 0) : Ask(next, number);
    }

    private string Ask(TrainingStrategy of, int number) => L[of.Ask, Values(of, number)].Value;
    private string Rule(TrainingStrategy of, int number) => L[of.Rule, Values(of, number)].Value;
    private object[] Values(TrainingStrategy of, int number) => Game switch
    {
        "sudoku" => [.. SudokuTraining.Lesson(of, number).Digits.Cast<object>()],
        _ => []
    };

    private async Task ShowMe()
    {
        note = Rule(strategy!, board);
        JS.PlayGameSound("show");
        if (sudoku is not null) sudoku.Show();
        if (topple is not null) await topple.ShowAsync();
        shapes?.Show();
    }

    private void Missed(string message) { if (!done) note = message; StateHasChanged(); }

    private async Task Solved()
    {
        if (done || strategy is not { } lesson) return;
        done = true;
        note = Rule(lesson, board);
        focusId = $"{Prefix}-lesson-next";
        StateHasChanged();
        if (board + 1 == lesson.Boards.Count) JS.PlayGameSound("learned", 700);
        if (board + 1 == lesson.Boards.Count) await Progress.AddAsync(lesson.Id);
    }

    private async Task NextAsync()
    {
        if (!done || strategy is not { } lesson) return;
        JS.PlayGameSound("next");
        if (board + 1 < lesson.Boards.Count) Begin(lesson, board + 1);
        else if (Following is { } next) Begin(next, 0);
        else { await CloseAsync(); return; }
        focusBoard = true;
    }

    private async Task CloseAsync()
    {
        try { if (module is not null) await module.InvokeVoidAsync("close", dialog); }
        catch (Exception error) when (error is JSException or JSDisconnectedException or TaskCanceledException) { }
    }

    private async Task LessonClosed()
    {
        if (!open) return;
        open = false;
        strategy = null;
        await Closed.InvokeAsync();
    }

    protected override async Task OnAfterRenderAsync(bool firstRender)
    {
        if (disposed || module is null || !open) return;
        try
        {
            if (focusBoard) { focusBoard = false; await module.InvokeVoidAsync("focusBoard", surface); }
            if (focusId is { } id) { focusId = null; await module.InvokeVoidAsync("focus", id); }
        }
        catch (Exception error) when (error is JSException or JSDisconnectedException or TaskCanceledException) { }
    }

    public async ValueTask DisposeAsync()
    {
        disposed = true;
        if (module is null) return;
        try { await module.DisposeAsync(); }
        catch (Exception error) when (error is JSException or JSDisconnectedException or TaskCanceledException) { }
    }
}
