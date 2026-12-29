using FamilyHub.Client.Core;
using Microsoft.Maui.ApplicationModel.DataTransfer;

namespace FamilyHub.App.Services;

// Shared free-play puzzles. A link that opens the app (Android intent, iOS URL, Windows protocol launch) waits here until its
// game screen takes it. A puzzle that arrives while that game's daily is half played waits in a queue per profile and game
// (owner, 18 Dec 2026: queue it) and is offered once the daily is done.
public static class GameLinks
{
    private static readonly object Gate = new();
    private static SharedGame? pending;
    private static bool pendingList; // a notification about the shopping opened the app
    private static (string User, string Id)? pendingTogether; // a shared Sudoku whose invitation was answered

    /// <summary>Raised with the game's route when a shared puzzle arrives.</summary>
    public static event Action<string>? Arrived;

    public static bool Receive(string? link)
    {
        if (link?.TrimEnd('/').Equals("familyhub://" + Groceries, StringComparison.OrdinalIgnoreCase) == true)
        {
            lock (Gate) pendingList = true;
            Arrived?.Invoke(Groceries);
            return true;
        }
        if (SharedGames.Parse(link) is not { } game) return false;
        lock (Gate) pending = game;
        Arrived?.Invoke(game.Game);
        return true;
    }

    /// <summary>Opens Sudoku on a shared board.</summary>
    public static void ReceiveTogether(string user, string id)
    {
        lock (Gate) pendingTogether = (user, id);
        Arrived?.Invoke("sudoku");
    }

    public static string? TakeTogether(string user)
    {
        lock (Gate)
        {
            if (pendingTogether is not { } taken || taken.User != user) return null;
            pendingTogether = null;
            return taken.Id;
        }
    }

    public const string Groceries = "groceries";
    public static string? PendingGame { get { lock (Gate) return pendingList ? Groceries : pending?.Game; } }
    public static void OpenedGroceries() { lock (Gate) pendingList = false; }

    public static SharedGame? Take(string game)
    {
        lock (Gate)
        {
            if (pending?.Game != game) return null;
            var taken = pending;
            pending = null;
            return taken;
        }
    }

    private static string QueueKey(string user, string game) => $"shared-{game}-{user}";
    private static SharedGame[] QueueItems(string user, string game) =>
        Preferences.Default.Get(QueueKey(user, game), "").Split('\n').Select(SharedGames.Parse)
            .OfType<SharedGame>().Where(shared => shared.Game == game).ToArray();
    public static void Queue(string user, SharedGame game) =>
        Preferences.Default.Set(QueueKey(user, game.Game), string.Join('\n', QueueItems(user, game.Game).Append(game).Distinct().Select(SharedGames.AppLink)));
    public static SharedGame? Queued(string user, string game) => QueueItems(user, game).FirstOrDefault();
    public static bool IsQueued(string user, SharedGame game) => QueueItems(user, game.Game).Contains(game);
    public static void Dequeue(string user, string game)
    {
        var remaining = QueueItems(user, game).Skip(1).ToArray();
        if (remaining.Length == 0) Preferences.Default.Remove(QueueKey(user, game));
        else Preferences.Default.Set(QueueKey(user, game), string.Join('\n', remaining.Select(SharedGames.AppLink)));
    }

    /// <summary>The sender's profile name, or null when the profile is unknown here.</summary>
    public static string? Sender(MusicSession session, SharedGame game) =>
        game.From == session.User ? null : session.Profiles.FirstOrDefault(profile => profile.Id == game.From)?.Name is { Length: > 0 } name ? name : null;

    /// <summary>Phones open the share sheet; computers copy the link. True when the link was copied.</summary>
    public static async Task<bool> ShareAsync(MusicSession session, SharedGame game, string text, string title)
    {
        var link = SharedGames.Link(session.Server, game);
        if (OperatingSystem.IsAndroid() || OperatingSystem.IsIOS())
        {
            await Share.Default.RequestAsync(new ShareTextRequest { Text = text, Uri = link, Title = title });
            return false;
        }
        await Clipboard.Default.SetTextAsync(text + " " + link);
        return true;
    }
}

// One game screen's view of shared puzzles: the one waiting for today's daily, and who sent the puzzle on the board.
public sealed class SharedPuzzles(MusicSession session, string game)
{
    public SharedGame? Queued { get; private set; } = GameLinks.Queued(session.User, game);

    /// <summary>
    /// Takes a shared puzzle that arrived for this game. With the daily half played it waits (Queued) and null is returned;
    /// otherwise it is returned to start now. Queued says which happened.
    /// </summary>
    public SharedGame? Arrive(bool dailyInProgress, out bool queued)
    {
        queued = false;
        if (GameLinks.Take(game) is not { } shared) return null;
        return Accept(shared, dailyInProgress, out queued);
    }

    public SharedGame? Accept(SharedGame shared, bool dailyInProgress, out bool queued)
    {
        queued = false;
        if (!dailyInProgress) return Starting(shared);
        GameLinks.Queue(session.User, shared);
        Queued = GameLinks.Queued(session.User, game);
        queued = true;
        return null;
    }

    public SharedGame? TakeQueued()
    {
        if (Queued is not { } shared) return null;
        GameLinks.Dequeue(session.User, game);
        Queued = GameLinks.Queued(session.User, game);
        return Starting(shared);
    }

    private SharedGame Starting(SharedGame shared)
    {
        Preferences.Default.Set($"shared-playing-{game}-{session.User}", shared.Puzzle + "~" + shared.From);
        return shared;
    }

    /// <summary>Who sent the puzzle on the board: their name, "" when unknown or sent by this profile, null when nobody sent it.</summary>
    public string? From(string puzzle) =>
        Preferences.Default.Get($"shared-playing-{game}-{session.User}", "").Split('~') is [var playing, var from] && playing == puzzle
            ? GameLinks.Sender(session, new SharedGame(game, puzzle, from)) ?? "" : null;

    public string Name(SharedGame shared) => GameLinks.Sender(session, shared) ?? "";
}

// Words for shared puzzles, the same in every game. An empty name is a sender this device does not know (or this profile).
public static class SharedText
{
    public static string Puzzle(Microsoft.Extensions.Localization.IStringLocalizer l, string from) =>
        from.Length > 0 ? l["{0}'s puzzle", from].Value : l["Shared puzzle"].Value;
    public static string Next(Microsoft.Extensions.Localization.IStringLocalizer l, string from) =>
        from.Length > 0 ? l["{0}'s puzzle is next", from].Value : l["A shared puzzle is next"].Value;
    public static string Waiting(Microsoft.Extensions.Localization.IStringLocalizer l, string from) =>
        from.Length > 0 ? l["{0} sent you a puzzle. It opens when you finish today's.", from].Value : l["A puzzle was shared with you. It opens when you finish today's."].Value;
    public static string Play(Microsoft.Extensions.Localization.IStringLocalizer l, string from) =>
        from.Length > 0 ? l["Play {0}'s puzzle", from].Value : l["Play the shared puzzle"].Value;
}
