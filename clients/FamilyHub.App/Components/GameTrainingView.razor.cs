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
    private int board, step = -1;
    private IReadOnlyList<SudokuStep> walk = [];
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
        (strategy, board, done, step) = (next, number, false, -1);
        walk = Game == "sudoku" ? SudokuTraining.Lesson(next, number).Walk : [];
        if (walk.Count > 0 && number == 0) { step = 0; note = Say(0); return; }
        // The first board says the rule at once and shows the way; the others only ask.
        note = number == 0 ? Rule(next, 0) : Ask(next, number);
    }

    // Some strategies are explained one idea at a time: on the first board at once, on the others with Show me.
    private bool Walking => step >= 0;
    private string Say(int at) => Say(walk[at]);
    private string Say(SudokuStep of) => L[of.Text, [.. of.Values.Cast<object>()]].Value;

    private async Task WalkAsync(int to)
    {
        // Safari gives a clicked button no focus. Back is gone on the first step.
        focusId = to > 0 && to < step ? $"{Prefix}-lesson-step-back" : $"{Prefix}-lesson-next";
        (step, note) = (to, Say(to));
        // Going back leaves the board as solved as it was.
        if (to + 1 < walk.Count) { JS.PlayGameSound("next"); return; }
        if (!done) { JS.PlayGameSound("right"); await Solved(); }
    }

    // "This square" for somebody who cannot see the board.
    private string Places() => " " + string.Join(", ", walk[step].Goal.Union(walk[step].Written.Keys).Select(cell => L["Row {0}, column {1}", cell / 9 + 1, cell % 9 + 1].Value));

    private string Ask(TrainingStrategy of, int number) => Game == "sudoku" && SudokuWalk.Ask(SudokuTraining.Lesson(of, number)) is { } ask ? Say(ask) : L[of.Ask, Values(of, number)].Value;
    private string Rule(TrainingStrategy of, int number) => walk.Count > 0 ? Say(walk.Count - 1) : L[of.Rule, Values(of, number)].Value;
    private object[] Values(TrainingStrategy of, int number) => Game switch
    {
        "sudoku" => [.. SudokuTraining.Lesson(of, number).Digits.Cast<object>()],
        _ => []
    };

    private async Task ShowMe()
    {
        if (walk.Count > 0) { await WalkAsync(0); return; }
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
        if (Walking && step + 1 < walk.Count) { await WalkAsync(step + 1); return; }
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
