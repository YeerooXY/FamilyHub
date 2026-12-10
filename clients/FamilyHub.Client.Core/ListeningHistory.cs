using System.Text.Json.Serialization;

namespace FamilyHub.Client.Core;

public sealed record ListeningEvent
{
    [JsonPropertyName("event_id")] public string EventId { get; init; } = Guid.NewGuid().ToString();
    [JsonPropertyName("recording_id")] public string RecordingId { get; init; } = "";
    [JsonPropertyName("started_at")] public DateTimeOffset StartedAt { get; init; }
    [JsonPropertyName("listened_seconds")] public double ListenedSeconds { get; init; }
    [JsonPropertyName("duration")] public double Duration { get; init; }
    [JsonPropertyName("position")] public double Position { get; init; }
    [JsonPropertyName("outcome")] public string Outcome { get; init; } = "stopped";
    [JsonPropertyName("source")] public string Source { get; init; } = "other";
    [JsonPropertyName("device_kind")] public string DeviceKind { get; init; } = "windows";
    [JsonPropertyName("track"), JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)]
    public Dictionary<string, string>? Track { get; init; }
}

public sealed record ListeningCounts
{
    [JsonPropertyName("plays")] public int Plays { get; init; }
    [JsonPropertyName("completes")] public int Completes { get; init; }
    [JsonPropertyName("skips")] public int Skips { get; init; }
    [JsonPropertyName("score")] public double Score { get; init; }
    [JsonPropertyName("last_early_skip")] public DateTimeOffset? LastEarlySkip { get; init; }
}

public sealed record ListeningSummary
{
    [JsonPropertyName("cleared_at")] public DateTimeOffset? ClearedAt { get; init; }
    [JsonPropertyName("recordings")] public Dictionary<string, ListeningCounts> Recordings { get; init; } = [];
    [JsonPropertyName("artists")] public Dictionary<string, ListeningCounts> Artists { get; init; } = [];
    [JsonPropertyName("genres")] public Dictionary<string, ListeningCounts> Genres { get; init; } = [];
    // Oldest first, including repeated plays.
    [JsonPropertyName("recent_history")] public List<string> RecentHistory { get; init; } = [];
}

public static class ListeningRecommendations
{
    /// <summary>Songs the listener has not just played or skipped early, in the order given. Radio uses this so its
    /// similarity order is kept instead of being re-sorted by taste.</summary>
    public static List<MusicTrack> Available(IEnumerable<MusicTrack> candidates, ListeningSummary? summary,
        IEnumerable<string> recentHistory, DateTimeOffset now)
    {
        var recent = recentHistory.TakeLast(50).ToHashSet();
        return candidates.DistinctBy(t => t.Id).Where(t => !recent.Contains(t.Id)
            && !(summary?.Recordings.GetValueOrDefault(t.Id)?.LastEarlySkip is { } at && now - at < TimeSpan.FromDays(7))).ToList();
    }

    /// <summary>Ranks songs by taste. Without <paramref name="variety"/> the order is always the same; with it each artist
    /// gets a random bonus and ties are shuffled, so Quick play starts differently each time.</summary>
    public static List<MusicTrack> Rank(IEnumerable<MusicTrack> candidates, ListeningSummary? summary,
        IEnumerable<string> recentHistory, DateTimeOffset now, Random? variety = null)
    {
        var history = recentHistory.TakeLast(200).ToList();
        var recent = history.TakeLast(50).ToHashSet();
        var tracks = candidates.DistinctBy(t => t.Id).ToList();
        var artists = (summary?.Artists ?? []).GroupBy(p => Similarity.Artist(new MusicTrack { Channel = p.Key }))
            .ToDictionary(g => g.Key, g => g.Sum(p => p.Value.Score + Math.Log2(1 + p.Value.Completes)));
        var genres = (summary?.Genres ?? []).GroupBy(p => GenreNames.Key(p.Key))
            .ToDictionary(g => g.Key, g => g.Sum(p => p.Value.Score));
        if (summary is null || summary.Artists.Count == 0)
        {
            var byId = tracks.ToDictionary(t => t.Id);
            foreach (var (id, index) in history.Select((id, index) => (id, index)))
                if (byId.TryGetValue(id, out var seed))
                {
                    var artist = Similarity.Artist(seed);
                    artists[artist] = artists.GetValueOrDefault(artist) + (index + 1d) / history.Count;
                }
        }
        var spread = variety is null ? 0 : Math.Max(3, artists.Values.DefaultIfEmpty(0).Max() * 0.6);
        var bonus = new Dictionary<string, double>();
        double Bonus(string artist) { if (!bonus.TryGetValue(artist, out var value)) bonus[artist] = value = variety!.NextDouble() * spread; return value; }
        var remaining = tracks.Where(t => !recent.Contains(t.Id)
            && !(summary?.Recordings.GetValueOrDefault(t.Id)?.LastEarlySkip is { } at && now - at < TimeSpan.FromDays(7)))
            .Select(t => (Track: t, Artist: Similarity.Artist(t), Score: artists.GetValueOrDefault(Similarity.Artist(t))
                + genres.GetValueOrDefault(GenreNames.Key(t.Genre)) + (variety is null ? 0 : Bonus(Similarity.Artist(t)))))
            .OrderByDescending(t => t.Score).ThenBy(t => variety is null ? 0 : variety.Next()).ThenBy(t => t.Track.Id, StringComparer.Ordinal).ToList();
        // Each step takes the best song after a penalty of 4 per song already taken from its artist, and avoids a third
        // song in a row by one artist while another artist is left. The penalty is the same for all of an artist's songs,
        // so only the next song of each artist competes; ties go to the earlier song in the sorted order. This keeps the
        // whole library (thousands of songs) to a few milliseconds on a phone's main thread.
        var queues = new List<(string Artist, Queue<(MusicTrack Track, double Score, int Order)> Songs)>();
        var byArtist = new Dictionary<string, int>();
        for (var order = 0; order < remaining.Count; order++)
        {
            var (track, artist, score) = remaining[order];
            if (!byArtist.TryGetValue(artist, out var at)) { byArtist[artist] = at = queues.Count; queues.Add((artist, new())); }
            queues[at].Songs.Enqueue((track, score, order));
        }
        var result = new List<MusicTrack>(remaining.Count);
        var used = new int[queues.Count];
        var genreUsed = new Dictionary<string, int>();
        var genreStep = Math.Max(2, remaining.Count == 0 ? 0 : remaining.Max(item => item.Score));
        var previous = -1; var run = 0; var previousGenre = "";
        var genreKeys = new Dictionary<string, string>();
        string GenreOf(int at)
        {
            var raw = queues[at].Songs.Peek().Track.Genre ?? "";
            if (!genreKeys.TryGetValue(raw, out var key)) genreKeys[raw] = key = GenreNames.Key(raw);
            return key;
        }
        while (result.Count < remaining.Count)
        {
            int best = -1, fallback = -1;
            double bestKey = 0, fallbackKey = 0;
            var otherGenre = false;
            for (var at = 0; at < queues.Count && !otherGenre; at++) otherGenre = queues[at].Songs.Count > 0 && GenreOf(at) != previousGenre;
            for (var at = 0; at < queues.Count; at++)
            {
                if (queues[at].Songs.Count == 0) continue;
                var head = queues[at].Songs.Peek();
                var genre = GenreOf(at);
                // A song from a genre already heard costs the best song's score per earlier song, so every genre the listener plays comes round before one repeats, and the same genre never follows
                // itself while another genre is left, so the queue moves between the styles the listener plays.
                var key = head.Score - 4 * used[at] - (genre == "" ? 0 : genreStep * genreUsed.GetValueOrDefault(genre));
                if (Better(at, key, fallback, fallbackKey)) { fallback = at; fallbackKey = key; }
                if ((run < 2 || at != previous) && (!otherGenre || genre != previousGenre) && Better(at, key, best, bestKey)) { best = at; bestKey = key; }
            }
            var chosen = best >= 0 ? best : fallback;
            previousGenre = GenreOf(chosen);
            if (previousGenre != "") genreUsed[previousGenre] = genreUsed.GetValueOrDefault(previousGenre) + 1;
            result.Add(queues[chosen].Songs.Dequeue().Track);
            used[chosen]++;
            run = chosen == previous ? run + 1 : 1; previous = chosen;
        }
        return result;

        bool Better(int at, double key, int other, double otherKey) =>
            other < 0 || key > otherKey || key == otherKey && queues[at].Songs.Peek().Order < queues[other].Songs.Peek().Order;
    }
}
