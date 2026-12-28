using Microsoft.AspNetCore.Components;
using Microsoft.JSInterop;
using static FamilyHub.App.Components.WordleModels;

namespace FamilyHub.App.Components;

// Every different word the player has guessed, daily and free play, is a collection to fill (owner, 17 Dec 2026). The
// words load once a visit; a guess that is not among them shows a New word pill. Daily guesses are checked on the device
// and sent later, so the check runs here rather than on the server's answer.
public partial class DailyWordle
{
    private HashSet<string>? guessedWords;
    private ElementReference guessedWordsDialog;
    private WordleWordsFound? guessedWordsView;
    private bool guessedWordsOpen, showGuessedWords;

    private async Task LoadGuessedWords()
    {
        try
        {
            var found = await Request<WordleWordsFound.Collection>(HttpMethod.Get, "collection");
            if (!disposed && found?.Words is { } words) GuessedWordsLoaded(words);
        }
        catch (Exception error) when (IsRequestError(error)) { Session.Report("wordle", "collection_failed", error); }
    }

    // The open collection has the newest list; a guess made on another device since the page opened is not new here.
    private void GuessedWordsLoaded(string[] words) => (guessedWords ??= new(StringComparer.Ordinal)).UnionWith(words);

    private void NoteGuessedWord(string guess)
    {
        var word = guess.ToLowerInvariant();
        if (guessedWords?.Add(word) != true) return;
        // A word outside the everyday list is a find: a gold pill and a longer sound (owner, 28 Dec 2026).
        var rare = !EverydayWords.Value.Contains(word);
        ShowToast(rare ? "Rare word" : "New word", rare ? "is-found is-rare" : "is-found");
        JS.PlayGameSound(rare ? "rareword" : "newword", 60);
    }

    private void OpenGuessedWords() { guessedWordsOpen = true; showGuessedWords = true; }

    private async Task ShowGuessedWordsDialog()
    {
        if (!showGuessedWords || module is null) return;
        showGuessedWords = false;
        await module.InvokeVoidAsync("open", guessedWordsDialog, "dw-words-open");
        if (guessedWordsView is not null) await guessedWordsView.FocusAsync();
    }
}
