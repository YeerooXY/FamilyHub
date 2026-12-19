using System.Text.Json;

namespace FamilyHub.Client.Core;

/// <summary>A result waiting to be sent. DataJson is the "data" object for the server.</summary>
public sealed record PendingFitness(string Id, string Kind, long At, string DataJson)
{
    public static string NewId() => Guid.NewGuid().ToString("N");

    /// <summary>The entry as the server will return it, to show it before it is sent.</summary>
    public FitnessEntry ToEntry() => new(Id, Kind, At, JsonSerializer.Deserialize<JsonElement>(DataJson));

    public static PendingFitness Beep(BeepAttempt attempt, int rung, string? id = null) => new(id ?? NewId(), "beep", attempt.When.ToUnixTimeSeconds(),
        JsonSerializer.Serialize(new Dictionary<string, object>
        {
            ["level"] = attempt.Level, ["shuttle"] = attempt.ShuttleInLevel, ["total_shuttles"] = attempt.TotalShuttles,
            ["distance_m"] = attempt.Meters, ["stopped_by"] = attempt.StoppedBy.ToString(), ["last_speed_kmh"] = attempt.LastSpeedKmh,
            ["start_kmh"] = attempt.StartKmh, ["step_kmh"] = attempt.StepKmh, ["ceiling_level"] = attempt.CeilingLevel, ["rung"] = rung
        }));

    public static PendingFitness WeighIn(double kg, DateTimeOffset when, string? id = null) => new(id ?? NewId(), "weighin", when.ToUnixTimeSeconds(),
        JsonSerializer.Serialize(new Dictionary<string, object> { ["kg"] = kg }));
}

/// <summary>What the server returned, with this device's newer changes on top, so a refresh never hides them.</summary>
public static class FitnessRefresh
{
    /// <param name="loaded">The server's entries.</param>
    /// <param name="waiting">What waited to be sent when the refresh began, then what waits now. An entry sent in between is in
    /// neither the answer nor the outbox, which is why the first part is needed.</param>
    /// <param name="changed">What was saved (or removed: null) on this device after the refresh began.</param>
    public static IReadOnlyList<FitnessEntry> Merge(IReadOnlyList<FitnessEntry> loaded, IEnumerable<PendingFitness> waiting,
        IEnumerable<(string Id, PendingFitness? Entry)> changed)
    {
        var all = loaded.ToDictionary(entry => entry.Id);
        foreach (var entry in waiting)
            if (!all.TryGetValue(entry.Id, out var known) || !Older(entry, known)) all[entry.Id] = entry.ToEntry();
        foreach (var (id, entry) in changed)
            if (entry is null) all.Remove(id); else all[id] = entry.ToEntry();
        return all.Values.OrderByDescending(entry => entry.At).ToList();
    }

    /// <summary>A plan carries the time it was changed, so a newer one on the server was changed on another device since.</summary>
    public static bool Older(PendingFitness entry, FitnessEntry known) => entry.Kind == "plan" && entry.Id == known.Id && known.At > entry.At;
}

/// <summary>
/// Results stay in a file on the phone until the server has them, so a finished test is never lost when the connection is down.
/// A result is removed only after the server accepted it.
/// </summary>
public sealed class FitnessOutbox(string path)
{
    readonly object gate = new();
    readonly SemaphoreSlim sending = new(1);

    public IReadOnlyList<PendingFitness> Pending()
    {
        lock (gate) return Read();
    }

    public void Add(PendingFitness entry)
    {
        lock (gate)
        {
            var all = Read().Where(item => item.Id != entry.Id).Append(entry).ToList();
            Write(all);
        }
    }

    /// <summary>Takes out what was sent another way or is no longer wanted.</summary>
    public void Remove(Predicate<PendingFitness> gone)
    {
        lock (gate)
        {
            var all = Read();
            if (all.RemoveAll(gone) > 0) Write(all);
        }
    }

    /// <summary>
    /// Sends everything waiting, oldest first, one flush at a time, so an older version never arrives after a newer one. An entry
    /// the server refuses (400) keeps waiting and lets the others through; any other failure stops here and keeps the rest.
    /// Returns how many were sent.
    /// </summary>
    public async Task<int> FlushAsync(Func<PendingFitness, Task> send, CancellationToken cancellationToken = default)
    {
        await sending.WaitAsync(cancellationToken);
        try
        {
            var sent = 0;
            foreach (var entry in Pending())
            {
                try { await send(entry); }
                catch (FamilyHubApiException refused) when (refused.StatusCode == 400) { continue; }
                catch (Exception) when (!OperatingSystem.IsBrowser()) { break; }
                // A newer version added during the send stays.
                Remove(item => item == entry);
                sent++;
            }
            return sent;
        }
        finally { sending.Release(); }
    }

    List<PendingFitness> Read()
    {
        try { return File.Exists(path) ? JsonSerializer.Deserialize<List<PendingFitness>>(File.ReadAllText(path)) ?? [] : []; }
        catch (JsonException) { return []; }
    }

    void Write(List<PendingFitness> all)
    {
        Directory.CreateDirectory(Path.GetDirectoryName(Path.GetFullPath(path))!);
        var temp = path + ".tmp";
        File.WriteAllText(temp, JsonSerializer.Serialize(all));
        File.Move(temp, path, overwrite: true);
    }
}
