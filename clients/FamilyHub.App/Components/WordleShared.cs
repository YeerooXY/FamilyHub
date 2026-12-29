using Microsoft.AspNetCore.Components;
using FamilyHub.App.Services;
using FamilyHub.Client.Core;
using Microsoft.JSInterop;
using static FamilyHub.App.Components.WordleModels;

namespace FamilyHub.App.Components;

// Shared words. A free-play word goes out as a link from the menu. A link that comes in plays its
// word as free play, unless today's word is half guessed: then it waits and takes the free-play button once today's is done.
// A shared word played before today's leads back to today's word when it is finished.
public partial class DailyWordle
{
    private SharedPuzzles? shares;
    private ElementReference newPuzzleDialog;
    private bool newPuzzleOpen, showNewPuzzle;

    private GameShareButton? shareWindow;
    private string? ShareWord => practice && puzzle?.LocalSolution is { Length: 5 } word ? word : null;
    private Task OpenShare() => shareWindow?.Open() ?? Task.CompletedTask;

    private void OpenNewPuzzle() { newPuzzleOpen = true; showNewPuzzle = true; }

    private async Task ShowNewPuzzleDialog()
    {
        if (!showNewPuzzle || module is null) return;
        showNewPuzzle = false;
        await module.InvokeVoidAsync("open", newPuzzleDialog, "dw-new-open");
    }

    private async Task RandomFromDialog()
    {
        await StartPractice();
        if (practice && module is not null) await module.InvokeVoidAsync("closePuzzleDialog", newPuzzleDialog, surface);
    }

    private async Task<bool> OpenInboxPuzzle(SharedGame shared)
    {
        if (disposed || practiceLoading || submitting || puzzle is null || module is null) return false;
        if (Shares.Accept(shared, DailyStarted, out _) is { } play)
        {
            await PlaySharedWord(play);
            if (!practice || puzzle.LocalSolution != shared.Puzzle) return false;
            await module.InvokeVoidAsync("closePuzzleDialog", newPuzzleDialog, surface);
        }
        else announcement = SharedText.Waiting(L, Shares.Name(shared));
        return true;
    }

    private SharedPuzzles Shares => shares ??= new(Session, "wordle");
    private bool DailyStarted => DailyPuzzle is { Status: "playing", Guesses.Length: > 0 };
    private bool DailyUnfinished => DailyPuzzle is { Status: "playing" };

    private void WatchShared() => GameLinks.Arrived += SharedArrived;
    private void StopShared() => GameLinks.Arrived -= SharedArrived;
    private void SharedArrived(string kind) { if (kind == "wordle") _ = InvokeAsync(TakeSharedAsync); }

    private async Task TakeSharedAsync()
    {
        if (disposed || puzzle is null || Session.User.Length == 0) return;
        var arrived = Shares.Arrive(DailyStarted, out var queued);
        if (arrived is not null || queued) JS.PlayGameSound("received");
        if (arrived is { } shared) await PlaySharedWord(shared);
        // A short message over the board; nothing stays under it.
        else if (queued) { ShowToast(SharedText.Next(L, Shares.Name(Shares.Queued!))); StateHasChanged(); }
    }

    private Task PlayQueuedWord() => practiceLoading || Shares.TakeQueued() is not { } shared ? Task.CompletedTask : PlaySharedWord(shared);

    private async Task PlaySharedWord(SharedGame shared)
    {
        await StartPracticeWith(shared.Puzzle);
        if (!practice || puzzle?.LocalSolution != shared.Puzzle) return;
        announcement = SharedText.Puzzle(L, Shares.Name(shared)) + ". " + L["Guess a five-letter word."].Value;
        StateHasChanged();
    }

    private async Task BackToDaily()
    {
        if (practiceLoading || !practice || dailySnapshot is not { } daily) return;
        if (module is not null)
        {
            try { await module.InvokeVoidAsync("leaveBoard", surface); }
            catch (Exception error) when (error is JSException or JSDisconnectedException) { }
        }
        boardEntering = true;
        _ = EndBoardEntry(practiceGame = Guid.NewGuid().ToString("N"));
        practice = false; dailySnapshot = null; practiceReview = null;
        draft = ""; revealRow = -1; message = null; shake = false; keyTurns = null; keyboardReleaseAt = 0;
        LoadPuzzle(daily);
        JS.PlayGameSound("newboard");
        announcement = "Today's word. Guess a five-letter word.";
        focusBoard = true;
        StateHasChanged();
        if (DayOver) await RefreshToday();
    }
}

// The word page after a free-play word: one button goes on, to the shared word that waits, back to today's unfinished word,
// or to a new random word.
public partial class DailyWordle
{
    private bool explanationNext;

    private string NextWordLabel => Shares.Queued is { } next ? SharedText.Play(L, Shares.Name(next))
        : DailyUnfinished ? L["Back to today's word"].Value : L["Next word"].Value;

    private async Task ExplanationClosed()
    {
        if (!explanationNext) return;
        explanationNext = false;
        if (!practice || !Finished) return;
        if (Shares.Queued is not null) await PlayQueuedWord();
        else if (DailyUnfinished) await BackToDaily();
        else await StartPractice();
    }
}

// Free play can keep to answers nobody in the family has guessed yet (owner, 18 Dec 2026). The choice stays per profile on
// the device; the server picks from the family's unguessed answers and falls back to the whole list once none are left.
public partial class DailyWordle
{
    private bool? newWordsOnly;
    private string NewWordsKey => $"wordle-new-only-{Session.User}";
    private bool NewWordsOnly => newWordsOnly ??= Preferences.Default.Get(NewWordsKey, false);

    private Microsoft.AspNetCore.Components.ElementReference newOnlyButton, extraHardButton;

    // Extra hard (owner, 29 Dec 2026): every second word is a rare one nobody has guessed, the others come from the whole dictionary.
    private bool? extraHard;
    private string ExtraHardKey => $"wordle-extra-hard-{Session.User}";
    private bool ExtraHard => extraHard ??= Preferences.Default.Get(ExtraHardKey, false);

    private string RandomPath => (NewWordsOnly, ExtraHard) switch { (true, true) => "random?new=1&hard=1", (true, _) => "random?new=1", (_, true) => "random?hard=1", _ => "random" };

    private async Task ToggleExtraHard()
    {
        extraHard = !ExtraHard;
        Preferences.Default.Set(ExtraHardKey, extraHard.Value);
        ShowToast(extraHard.Value ? "Rare words can be the answer too" : "Only everyday words");
        StateHasChanged();
        try { await extraHardButton.FocusAsync(preventScroll: true); } catch (Exception error) when (error is JSException or InvalidOperationException) { }
    }

    private async Task ToggleNewWordsOnly()
    {
        newWordsOnly = !NewWordsOnly;
        Preferences.Default.Set(NewWordsKey, newWordsOnly.Value);
        ShowToast(newWordsOnly.Value ? "Only words the family hasn't guessed" : "Any word from the list");
        StateHasChanged();
        // Safari does not focus a button on click; keep focus on the toggle.
        try { await newOnlyButton.FocusAsync(preventScroll: true); } catch (Exception error) when (error is JSException or InvalidOperationException) { }
    }
}
