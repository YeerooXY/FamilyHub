using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using System.Text.Json.Serialization;
using FamilyHub.Client.Core;

namespace FamilyHub.App.Services;

public sealed partial class MusicSession
{
    /// <param name="toChange">The value is written back: a file that cannot be read right now is an error then, not an empty list.</param>
    private T ReadHistory<T>(string suffix, T fallback, bool toChange = false)
    {
        lock (historyStorageLock)
        {
            if (Offline is null) return fallback;
            try { return JsonSerializer.Deserialize<T>(HeldFile.ReadAllText(Path.Combine(Offline.RootDirectory, "history" + suffix.Replace(":", "-") + ".json"))) ?? fallback; }
            catch (Exception error) when (error is JsonException or FileNotFoundException or DirectoryNotFoundException
                || !toChange && error is IOException or UnauthorizedAccessException) { return fallback; }
        }
    }

    private void WriteHistory<T>(string suffix, T value)
    {
        lock (historyStorageLock)
        {
            if (Offline is null) return;
            var target = Path.Combine(Offline.RootDirectory, "history" + suffix.Replace(":", "-") + ".json");
            var temporary = target + ".tmp";
            File.WriteAllText(temporary, JsonSerializer.Serialize(value));
            HeldFile.Replace(temporary, target);
        }
    }

    public Dictionary<string, double> ArtistPreferences()
    {
        var summary = ReadHistory<ListeningSummary?>(":summary", null);
        return (summary?.Artists ?? []).GroupBy(p => Similarity.Artist(new MusicTrack { Channel = p.Key }))
            .ToDictionary(g => g.Key, g => g.Sum(p => p.Value.Score));
    }

    public List<MusicTrack> RankRecommendations(IEnumerable<MusicTrack> candidates) => ListeningRecommendations.Rank(
        candidates, ReadHistory<ListeningSummary?>(":summary", null), ListeningHistory(), DateTimeOffset.UtcNow);

    public List<MusicTrack> AvailableRecommendations(IEnumerable<MusicTrack> candidates) => ListeningRecommendations.Available(
        candidates, ReadHistory<ListeningSummary?>(":summary", null), ListeningHistory(), DateTimeOffset.UtcNow);

    public Dictionary<string, int> GenrePlayCounts()
    {
        var summary = ReadHistory<ListeningSummary?>(":summary", null);
        if (summary is not null)
            return summary.Genres.GroupBy(row => GenreNames.Key(row.Key))
                .ToDictionary(group => group.Key, group => group.Sum(row => row.Value.Plays));
        var tracks = Library.Concat(DeviceTracks).DistinctBy(track => track.Id).ToDictionary(track => track.Id);
        return ListeningHistory().Where(tracks.ContainsKey).GroupBy(id => GenreNames.Key(tracks[id].Genre))
            .ToDictionary(group => group.Key, group => group.Count());
    }

    public void QueueListeningEvent(MusicTrack track, DateTimeOffset started, double seconds, double duration, double position, string outcome, string source, string owner)
    {
        if (owner != HistoryOwner || string.IsNullOrEmpty(User) || PlaybackPreferences.ListeningHistoryPaused || !double.IsFinite(seconds) || !double.IsFinite(duration) || !double.IsFinite(position) || (seconds <= 0 && outcome == "stopped") || duration <= 0 || duration > 86400) return;
        static string Tag(string value) => string.Concat(value.Where(c => c >= ' ').Take(200)).Trim();
        // A song that ends must not stop the player because its event could not be kept.
        try
        {
            lock (historyStorageLock)
            {
                var pending = ReadHistory<List<ListeningEvent>>(":pending", [], toChange: true);
                pending.Add(new() { RecordingId = track.Id, StartedAt = started, ListenedSeconds = Math.Clamp(seconds, 0, duration),
                    Duration = duration, Position = Math.Clamp(position, 0, duration), Outcome = outcome, Source = source,
                    DeviceKind = DeviceInfo.Current.Platform == DevicePlatform.WinUI ? "windows" : DeviceInfo.Current.Platform == DevicePlatform.Android ? "android" : "iphone",
                    Track = new() { ["title"] = Tag(track.Title), ["channel"] = Tag(track.Channel),
                        ["library_album"] = Tag(track.LibraryAlbum), ["genre"] = Tag(track.Genre) } });
                WriteHistory(":pending", pending.TakeLast(2000).ToList());
            }
        }
        catch (Exception error) when (error is IOException or UnauthorizedAccessException) { Report("music", "history_not_kept", error); }
        _ = SyncHistoryAsync();
    }

    public async Task SyncHistoryAsync()
    {
        if (!Connected || Api is null || string.IsNullOrEmpty(User)) return;
        var key = HistoryKey; var api = Api; var version = accountVersion;
        if (!await historyGate.WaitAsync(0)) return;
        try
        {
            if (version != accountVersion) return;
            using var timeout = new CancellationTokenSource(TimeSpan.FromSeconds(15));
            // Dirty offline preferences (including pause) reach the server before queued events.
            if (ReadPreferences().Dirty)
            {
                var saved = await api.SavePreferencesAsync(PlaybackPreferences, timeout.Token, background: true);
                if (version != accountVersion) return;
                PlaybackPreferences = saved; StorePreferences(saved, false);
            }
            while (version == accountVersion)
            {
                var batch = ReadHistory<List<ListeningEvent>>(":pending", []).Take(100).ToList();
                if (batch.Count == 0) break;
                var ack = await api.RequestJsonAsync<HistoryAck>(HttpMethod.Post, "/api/listening/events", new { events = batch }, timeout.Token, background: true);
                if (version != accountVersion) return;
                var ids = ack.Acknowledged.ToHashSet();
                if (!batch.All(e => ids.Contains(e.EventId))) return;
                lock (historyStorageLock)
                {
                    var pending = ReadHistory<List<ListeningEvent>>(":pending", [], toChange: true).Where(e => !ids.Contains(e.EventId)).ToList();
                    WriteHistory(":pending", pending);
                }
            }
            var summary = await api.RequestJsonAsync<ListeningSummary>(HttpMethod.Get, "/api/listening/summary", cancellationToken: timeout.Token, background: true);
            if (version != accountVersion) return;
            var previous = ReadHistory<ListeningSummary?>(":summary", null);
            if (summary.ClearedAt is { } cleared && (previous?.ClearedAt is null || cleared > previous.ClearedAt))
            {
                WriteHistory(":legacy", new List<string>());
                Preferences.Default.Set(key + ":migrated", "true");
                Preferences.Default.Set(key + ":generation", Guid.NewGuid().ToString());
            }
            if (Preferences.Default.Get(key + ":migrated", "false") != "true")
            {
                WriteHistory(":legacy", ListeningHistory());
                Preferences.Default.Set(key + ":migrated", "true");
            }
            var legacy = ReadHistory<List<string>>(":legacy", []);
            var pendingIds = ReadHistory<List<ListeningEvent>>(":pending", []).Select(e => e.RecordingId);
            Preferences.Default.Set(PreferenceKey(Server, User) + ":listening-history", JsonSerializer.Serialize(
                legacy.Concat(summary.RecentHistory).Concat(pendingIds).TakeLast(200)));
            WriteHistory(":summary", summary); HistoryRevision++;
            Changed?.Invoke();
        }
        catch (Exception error) when (error is HttpRequestException or IOException or FamilyHubApiException or OperationCanceledException or JsonException or UnauthorizedAccessException) { }
        finally { historyGate.Release(); }
    }

    public async Task ClearListeningHistoryAsync()
    {
        var api = OnlineApi(); var version = accountVersion;
        using var timeout = new CancellationTokenSource(TimeSpan.FromSeconds(10));
        await historyGate.WaitAsync(timeout.Token);
        try
        {
            EnsureCurrent(version);
            var cleared = await api.RequestJsonAsync<HistoryClear>(HttpMethod.Delete, "/api/listening/history", cancellationToken: timeout.Token);
            EnsureCurrent(version);
            Preferences.Default.Set(HistoryKey + ":generation", Guid.NewGuid().ToString());
            WriteHistory(":pending", new List<ListeningEvent>());
            WriteHistory(":legacy", new List<string>());
            WriteHistory(":summary", new ListeningSummary { ClearedAt = cleared.ClearedAt });
            Preferences.Default.Set(HistoryKey + ":migrated", "true");
            Preferences.Default.Set(PreferenceKey(Server, User) + ":listening-history", "[]");
            HistoryRevision++; SetMessage("Listening history cleared.", "success");
        }
        finally { historyGate.Release(); }
    }

    private List<string> ListeningHistory()
    {
        try { return JsonSerializer.Deserialize<List<string>>(Preferences.Default.Get(PreferenceKey(Server, User) + ":listening-history", "[]")) ?? []; }
        catch (JsonException) { return []; }
    }

    public bool HasListeningHistory => ListeningHistory().Count > 0;

    // Most recent first, one entry per recording, limited to recordings this device can still resolve.
    public List<MusicTrack> RecentlyPlayed(int count)
    {
        var source = (Connected ? Library : Downloads).DistinctBy(t => t.Id).ToDictionary(t => t.Id);
        return ListeningHistory().AsEnumerable().Reverse().Distinct().Select(id => source.GetValueOrDefault(id)).OfType<MusicTrack>().Take(count).ToList();
    }

    public void RecordListen(MusicTrack track)
    {
        if (string.IsNullOrEmpty(User)) return;
        if (PlaybackPreferences.ListeningHistoryPaused) return;
        var recent = ListeningHistory();
        recent.Add(track.Id); HistoryRevision++;
        Preferences.Default.Set(PreferenceKey(Server, User) + ":listening-history", JsonSerializer.Serialize(recent.TakeLast(200)));
    }

    // A new random start each press: the same taste ranking would begin with the same song every time.
    public List<MusicTrack> QuickPlayQueue() => ListeningRecommendations.Rank(Connected ? Library : Downloads,
        ReadHistory<ListeningSummary?>(":summary", null), ListeningHistory(), DateTimeOffset.UtcNow, Random.Shared);
}
