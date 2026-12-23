using System.Collections.Concurrent;
using System.Security.Cryptography;
using System.Text;
using System.Text.RegularExpressions;
using FamilyHub.App.Services;
using FamilyHub.Client.Core;

namespace FamilyHub.App.Components;

/// <summary>Files fitness screens keep on this device, separate for each server and profile.</summary>
static class FitnessLocal
{
    public static string Owner(MusicSession session) =>
        Convert.ToHexString(SHA256.HashData(Encoding.UTF8.GetBytes(session.Server + "\n" + session.User)));

    public static string Folder()
    {
        try { return Microsoft.Maui.Storage.FileSystem.AppDataDirectory; }
        catch (Exception) { return Path.GetTempPath(); }
    }

    // One outbox per file for the whole app: it guards its file with its own lock, and several screens save at the same time.
    static readonly ConcurrentDictionary<string, FitnessOutbox> Files = new();
    static FitnessOutbox Open(string file) => Files.GetOrAdd(Path.Combine(Folder(), file), static path => new FitnessOutbox(path));

    public static FitnessOutbox Lifts(MusicSession session) => Open($"workout-outbox-{Owner(session)}.json");
    public static FitnessOutbox Runs(MusicSession session) => Open($"cardio-outbox-{Owner(session)}.json");
    /// <summary>Plan changes and activities.</summary>
    public static FitnessOutbox Changes(MusicSession session) => Open($"changes-outbox-{Owner(session)}.json");
    public static FitnessOutbox BeepTests(MusicSession session) => Open("fitness-outbox-" + Regex.Replace(session.User, "[^A-Za-z0-9_-]", "_") + ".json");
    public static FitnessOutbox[] Outboxes(MusicSession session) => [Lifts(session), Runs(session), Changes(session), BeepTests(session)];

    /// <summary>The workout chosen for today and the ones not saved yet.</summary>
    public static WorkoutMemory Memory(MusicSession session) => WorkoutMemory.Load(Path.Combine(Folder(), $"workout-memory-{Owner(session)}.json"), DateOnly.FromDateTime(DateTime.Now));

    public static FitnessPhotos Photos(MusicSession session) => new(Path.Combine(Folder(), "record-photos-" + Owner(session)));
}
