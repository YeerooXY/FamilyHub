using System.Text.Json;
using Microsoft.JSInterop;
using FamilyHub.Client.Core;
using static FamilyHub.App.Components.WordleModels;

namespace FamilyHub.App.Components;

public partial class DailyWordle
{
    private static HashSet<string> ReadWords(params string[] resources)
    {
        var words = new HashSet<string>(StringComparer.Ordinal);
        foreach (var name in resources)
        {
            using var stream = typeof(DailyWordle).Assembly.GetManifestResourceStream(name)!;
            using var reader = new StreamReader(stream);
            words.UnionWith(reader.ReadToEnd().Split((char[]?)null, StringSplitOptions.RemoveEmptyEntries));
        }
        return words;
    }

    // Every accepted guess, the extra words included. Grading counts all of them as still possible, as the server does.
    private static readonly Lazy<HashSet<string>> EverydayWords = new(() => ReadWords("FamilyHub.Wordle.Guesses"));
    private static readonly Lazy<HashSet<string>> AllowedWords = new(() => ReadWords("FamilyHub.Wordle.Guesses", "FamilyHub.Wordle.ExtraGuesses"));

    internal static bool Knows(string word) => AllowedWords.Value.Contains(word.ToLowerInvariant());

    private sealed record SavedGuesses(string Date, string[] Words, long?[]? Times = null);
    private sealed record SavedClock(string Date, int Row, long Milliseconds);
    private string SaveKey => $"wordle.pending:{Session.Server}:{Session.User}";
    private string ClockKey => SaveKey + ":clock";
    private SavedClock? clock;
    private long? clockStarted;
    private int confirmed;
    private bool syncing, syncFailed;

    private sealed record Activity(string Date, int? Row, int DraftCount, string Draft);
    private readonly string activityView = Guid.NewGuid().ToString("N");
    private Activity? lastActivity, pendingActivity;
    private Task activityTask = Task.CompletedTask;
    private long nextHeartbeat;
    private bool liveVisible = true;
    private const int RevealMilliseconds = 1700;
    private const int WinReviewMilliseconds = 3000;
    private long resultRevealUntil;
    private int reviewRequest;

    private void WordleVisibilityChanged() => _ = InvokeAsync(PublishActivity);

    private void PauseClock()
    {
        if (clock is null || clockStarted is not { } start) return;
        clock = clock with { Milliseconds = clock.Milliseconds + Environment.TickCount64 - start };
        clockStarted = null;
        Preferences.Default.Set(ClockKey, JsonSerializer.Serialize(clock));
    }

    private void UpdateClock()
    {
        if (practice) return;
        if (puzzle is not { Status: "playing", LocalSolution: not null } active || !liveVisible || !Session.UiActive)
        {
            PauseClock();
            return;
        }
        if (clock?.Date != active.Date || clock.Row != active.Guesses.Length)
        {
            PauseClock();
            SavedClock? saved = null;
            try { saved = JsonSerializer.Deserialize<SavedClock>(Preferences.Default.Get(ClockKey, "null")); }
            catch (JsonException) { }
            clock = saved?.Date == active.Date && saved.Row == active.Guesses.Length
                ? saved : new SavedClock(active.Date, active.Guesses.Length, 0);
        }
        clockStarted ??= Environment.TickCount64;
    }

    private void PublishActivity()
    {
        if (disposed || puzzle is null || practice) return;
        UpdateClock();
        var playing = liveVisible && Session.UiActive && puzzle.Status == "playing";
        if (!playing && lastActivity?.Row is null) return;
        var activity = new Activity(puzzle.Date, playing ? puzzle.Guesses.Length : null, playing ? draft.Length : 0, playing ? draft : "");
        var now = Environment.TickCount64;
        if (activity == lastActivity && now < nextHeartbeat) return;
        lastActivity = pendingActivity = activity;
        nextHeartbeat = now + 4000;
        if (activityTask.IsCompleted) activityTask = SendActivity();
    }

    private object ActivityPayload(Activity activity) => new
    {
        view = activityView, date = activity.Date, row = activity.Row, draft_count = activity.DraftCount, draft = activity.Draft
    };

    private async Task SendActivity()
    {
        while (!disposed && pendingActivity is { } activity)
        {
            pendingActivity = null;
            try { await Request<JsonElement>(HttpMethod.Put, "activity", ActivityPayload(activity)); }
            catch (Exception error) when (IsRequestError(error)) { Session.Report("wordle", "activity_failed", error); }
        }
    }

    private async Task ClearActivity(FamilyHubApi? api)
    {
        if (api is null || lastActivity is not { } activity) return;
        await activityTask;
        using var timeout = new CancellationTokenSource(TimeSpan.FromSeconds(2));
        try
        {
            await api.RequestJsonAsync<JsonElement>(HttpMethod.Put, "/api/wordle/activity",
                ActivityPayload(new Activity(activity.Date, null, 0, "")), timeout.Token, background: true);
        }
        catch (Exception error) when (IsRequestError(error)) { Session.Report("wordle", "activity_failed", error); }
    }

    private async Task ShowReviewAfterReveal(string date, long remaining, bool won)
    {
        var request = ++reviewRequest;
        try
        {
            if (module is null || !await module.InvokeAsync<bool>("afterReveal", lifetime.Token, surface, remaining, won) ||
                disposed || request != reviewRequest || showMemberBoard || !Session.UiActive || puzzle?.Date != date ||
                puzzle.Status != (won ? "won" : "lost")) return;

            OpenFamilyBoard(Session.User, automatic: true);
            StateHasChanged();
        }
        catch (Exception error) when (error is JSDisconnectedException or OperationCanceledException or ObjectDisposedException) { }
    }

    private static Puzzle AddGuess(Puzzle active, string word, string solution, long? time = null)
    {
        var remaining = solution.ToCharArray();
        string[] marks = ["absent", "absent", "absent", "absent", "absent"];
        for (var i = 0; i < word.Length; i++)
        {
            if (word[i] != solution[i]) continue;
            marks[i] = "correct";
            remaining[i] = '\0';
        }
        for (var i = 0; i < word.Length; i++)
        {
            if (marks[i] == "correct") continue;
            var match = Array.IndexOf(remaining, word[i]);
            if (match < 0) continue;
            marks[i] = "present";
            remaining[match] = '\0';
        }
        Guess[] guesses = [.. active.Guesses, new Guess(word, marks, time)];
        string status = word == solution ? "won" : guesses.Length == 6 ? "lost" : "playing";
        return active with { Guesses = guesses, Status = status, Answer = status == "playing" ? null : solution };
    }

    private void SubmitLocally(Puzzle active, string solution)
    {
        var word = draft.ToLowerInvariant();
        if (word != solution && !AllowedWords.Value.Contains(word))
        {
            Warn("Not in word list");
            return;
        }
        UpdateClock();
        PauseClock();
        var updated = AddGuess(active, word, solution,
            clock?.Date == active.Date && clock.Row == active.Guesses.Length ? clock.Milliseconds : null);
        if (!practice)
        {
            var saved = new SavedGuesses(active.Date, updated.Guesses.Select(g => g.Word).ToArray(),
                updated.Guesses.Select(g => g.ActiveMs).ToArray());
            Preferences.Default.Set(SaveKey, JsonSerializer.Serialize(saved));
            Preferences.Default.Remove(ClockKey);
        }
        clock = null;
        var keysBefore = new Dictionary<char, string>(keyboard);
        LoadPuzzle(updated);
        if (Finished && !practice) resultRevealUntil = Environment.TickCount64 +
            (updated.Status == "won" ? WinReviewMilliseconds : RevealMilliseconds);
        revealRow = updated.Guesses.Length - 1;
        NoteEnding();
        HoldReveal(keysBefore, updated.Status);
        announcement = RowLabel(revealRow, draft, updated.Guesses[^1]);
        NoteGuessedWord(word);
        draft = "";
        PublishActivity();
        message = null;
        shake = false;
        focusResult = Finished;
        StateHasChanged();
        if (!practice) _ = SyncGuesses();
        else if (Finished) _ = LoadPracticeReview();
    }

    private void RestoreLocalProgress(Puzzle server)
    {
        confirmed = server.Guesses.Length;
        var json = Preferences.Default.Get(SaveKey, "");
        SavedGuesses? saved = null;
        try { if (json.Length != 0) saved = JsonSerializer.Deserialize<SavedGuesses>(json); }
        catch (JsonException) { }
        if (saved?.Date == server.Date && saved.Words is { Length: <= 6 } words &&
            words.All(IsPuzzleWord) && words.Length > confirmed && server.Status == "playing" &&
            server.LocalSolution is { } solution && IsPuzzleWord(solution) &&
            server.Guesses.Select(g => g.Word).SequenceEqual(words.Take(confirmed)))
        {
            for (var index = confirmed; index < words.Length; index++)
            {
                if (server.Status != "playing") break;
                var word = words[index];
                if (!server.Guesses.Any(g => g.Word == word))
                    server = AddGuess(server, word, solution, saved.Times?.ElementAtOrDefault(index));
            }
        }
        else if (json.Length != 0)
        {
            Preferences.Default.Remove(SaveKey);
        }
        LoadPuzzle(server);
    }

    // Saves today's guesses. A free-play word may already be on the board by then: it stays there, and its guesses are never sent
    // as today's (25 Dec 2026: the finished word of the day replaced a shared word that had just been started).
    private async Task SyncGuesses()
    {
        if (disposed || syncing || DailyPuzzle is not { } daily || confirmed >= daily.Guesses.Length) return;
        syncing = true;
        try
        {
            while (!disposed && DailyPuzzle is { } active && confirmed < active.Guesses.Length)
            {
                var updated = await RequestPuzzle(HttpMethod.Post, "guess", new {
                    date = active.Date, word = active.Guesses[confirmed].Word, guess_count = confirmed,
                    guess_active_ms = active.Guesses[confirmed].ActiveMs
                });
                if (disposed) return;
                if (updated.Date != active.Date || updated.Guesses.Length <= confirmed ||
                    !updated.Guesses.Select(g => g.Word).SequenceEqual(DailyPuzzle.Guesses.Take(updated.Guesses.Length).Select(g => g.Word)))
                {
                    await ResolveSyncConflict();
                    syncFailed = false;
                    return;
                }
                confirmed = updated.Guesses.Length;
                if (updated.Status != "playing")
                    LoadDaily(updated with { LocalSolution = active.LocalSolution, Family = null });
            }
            if (!disposed)
            {
                syncFailed = false;
                Preferences.Default.Remove(SaveKey);
                if (DailyDone) await RefreshFamily();
                else if (stats is not null) await LoadStats();
            }
        }
        catch (FamilyHubApiException error) when (error.StatusCode is 400 or 409 or 422)
        {
            try { await ResolveSyncConflict(); syncFailed = false; }
            catch (Exception failure) when (IsRequestError(failure)) { Session.Report("wordle", "sync_failed", failure); syncFailed = true; }
        }
        catch (Exception error) when (IsRequestError(error)) { Session.Report("wordle", "sync_failed", error); syncFailed = true; }
        finally
        {
            syncing = false;
            if (!disposed) StateHasChanged();
        }
    }

    private void LoadDaily(Puzzle daily)
    {
        if (!practice) { LoadPuzzle(daily); return; }
        if (daily.Family is { } boards) ApplyFamily(boards, daily.FamilyRevealed);
        dailySnapshot = daily with { Family = null, FamilyRevealed = false };
    }

    private async Task ResolveSyncConflict()
    {
        var updated = await RequestPuzzle(HttpMethod.Get, TodayRequest);
        if (disposed) return;
        Preferences.Default.Remove(SaveKey);
        confirmed = updated.Guesses.Length;
        LoadDaily(updated);
        if (practice) return;
        revealRow = -1;
        draft = "";
        PublishActivity();
        message = "The server’s board has changed. Your saved guesses are shown.";
        focusResult = Finished;
        focusBoard = !Finished;
    }
}
