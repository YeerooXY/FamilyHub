using System.Text.Json;

namespace FamilyHub.Client.Core;

/// <summary>A result waiting to be sent. DataJson is the "data" object for the server.</summary>
public sealed record PendingFitness(string Id, string Kind, long At, string DataJson)
{
    public static string NewId() => Guid.NewGuid().ToString("N");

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

/// <summary>
/// Results stay in a file on the phone until the server has them, so a finished test is never lost when the connection is down.
/// A result is removed only after the server accepted it.
/// </summary>
public sealed class FitnessOutbox(string path)
{
    readonly object gate = new();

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

    /// <summary>Sends everything waiting, oldest first. Stops at the first failure and keeps the rest. Returns how many were sent.</summary>
    public async Task<int> FlushAsync(Func<PendingFitness, Task> send)
    {
        var sent = 0;
        foreach (var entry in Pending())
        {
            try { await send(entry); }
            catch (Exception) when (!OperatingSystem.IsBrowser()) { break; }
            lock (gate) Write(Read().Where(item => item.Id != entry.Id).ToList());
            sent++;
        }
        return sent;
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
