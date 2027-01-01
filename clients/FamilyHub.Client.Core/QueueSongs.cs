namespace FamilyHub.Client.Core;

/// <summary>What travels with a queue's song IDs to another device: which songs the listener queued, and the songs' names.</summary>
public static class QueueSongs
{
    /// <summary>What the repeat button chooses next: off, the whole list, one song.</summary>
    public static string NextRepeat(string? mode) => mode switch { "all" => "one", "one" => "off", _ => "all" };

    /// <summary>Start a new shuffle pass with the selected song, preserving queued songs and an audible crossfade.</summary>
    public static List<MusicTrack> ShuffledPass(IReadOnlyList<MusicTrack> songs, int current,
        IReadOnlySet<MusicTrack> queued, Random random, bool crossfading = false)
    {
        var upcoming = songs.Skip(current + (crossfading ? 2 : 1)).Concat(songs.Take(current)).ToList();
        var manual = upcoming.Where(queued.Contains).ToList();
        var remaining = upcoming.Where(t => !queued.Contains(t)).ToArray();
        random.Shuffle(remaining);
        return [.. songs.Skip(current).Take(crossfading ? 2 : 1), .. manual, .. remaining];
    }

    // A check-in holds at most 64 KB, and 1000 song IDs take about half of it.
    private const int MaxNames = 200, NameBudget = 16_000, NameLength = 200;

    /// <summary>The places after the current song that hold songs the listener queued; null when there are none.</summary>
    public static List<int>? Positions(IReadOnlyList<MusicTrack> queue, IReadOnlySet<MusicTrack> queued, int index)
    {
        if (queued.Count == 0) return null;
        var found = new List<int>();
        for (var i = Math.Max(0, index + 1); i < queue.Count; i++) if (queued.Contains(queue[i])) found.Add(i);
        return found.Count > 0 ? found : null;
    }

    /// <summary>Songs outside the library first (the other device cannot look them up), then the others while they fit.</summary>
    public static List<PlaybackDeviceTrack>? Names(IEnumerable<MusicTrack> tracks)
    {
        var names = new List<PlaybackDeviceTrack>();
        var seen = new HashSet<string>(StringComparer.Ordinal);
        var left = NameBudget;
        foreach (var track in tracks.Where(t => t.Title.Length > 0 && t.Title != t.Id).OrderBy(t => t.Saved))
        {
            if (!seen.Add(track.Id)) continue;
            var row = new PlaybackDeviceTrack { Id = track.Id, Title = Clean(track.Title), Channel = Clean(track.Channel) };
            left -= 60 + Size(row.Id) + Size(row.Title) + Size(row.Channel);
            if (left < 0 || names.Count == MaxNames) break;
            names.Add(row);
        }
        return names.Count > 0 ? names : null;
    }

    private static string Clean(string text)
    {
        var clean = string.Concat(text.Where(c => !char.IsControl(c)));
        return clean.Length <= NameLength ? clean : clean[..NameLength];
    }

    // JSON writes every character outside plain ASCII as six.
    private static int Size(string text) => text.Sum(c => char.IsAsciiLetterOrDigit(c) || c is ' ' or '-' or '_' or '.' or ',' or '(' or ')' ? 1 : 6);
}
