using System.Text.RegularExpressions;
using FamilyHub.Client.Core;

namespace FamilyHub.App.Services;

/// <summary>
/// The strategies a person has learned in the training of a game. They are kept on the device and on the server with the game results, and
/// wait in a file until the server has them.
/// </summary>
public sealed class TrainingProgress(MusicSession session, string game)
{
    private static readonly TimeSpan RequestTimeout = TimeSpan.FromSeconds(8);
    private HashSet<string>? learned;
    private string? owner;

    private string Key => $"training-{session.User}-{game}";
    private FitnessOutbox Outbox => new(Path.Combine(FileSystem.AppDataDirectory, $"training-outbox-{game}-" + Regex.Replace(session.User, "[^A-Za-z0-9_-]", "_") + ".json"));

    public IReadOnlySet<string> Learned
    {
        get
        {
            if (learned is not null && owner == session.User) return learned;
            owner = session.User;
            return learned = [.. Preferences.Default.Get(Key, "").Split(',', StringSplitOptions.RemoveEmptyEntries)];
        }
    }

    public async Task AddAsync(string strategy)
    {
        if (Learned.Contains(strategy)) return;
        Keep([strategy]);
        Outbox.Add(GameTraining.Learned(game, strategy, DateTimeOffset.UtcNow));
        await SyncAsync();
    }

    /// <summary>Sends what waits and takes over what was learned on other devices. True when something new came.</summary>
    public async Task<bool> SyncAsync()
    {
        if (session.Api is not { } api) return false;
        var user = session.User;
        try
        {
            using var timeout = new CancellationTokenSource(RequestTimeout);
            await Outbox.FlushAsync(entry => api.SaveFitnessAsync(entry, timeout.Token));
            var entries = await api.GetFitnessAsync(GameTraining.Kind, timeout.Token);
            if (user != session.User) return false;
            var before = Learned.Count;
            Keep(entries.Where(entry => entry.Data.GetProperty("game").GetString() == game).Select(entry => entry.Data.GetProperty("strategy").GetString()!));
            return Learned.Count > before;
        }
        catch (Exception error) when (error is HttpRequestException or OperationCanceledException or FamilyHubApiException or IOException) { return false; }
    }

    private void Keep(IEnumerable<string> strategies)
    {
        _ = Learned;
        learned!.UnionWith(strategies);
        Preferences.Default.Set(Key, string.Join(',', learned));
    }
}
