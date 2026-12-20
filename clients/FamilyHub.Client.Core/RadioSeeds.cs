namespace FamilyHub.Client.Core;

/// <summary>Picks the song a radio asks about next. The list for one song is finite, so the radio goes on with the songs it
/// brought in: in their order, one per artist first. That keeps it in the style of the first song and still finds new ones.</summary>
public sealed class RadioSeeds
{
    private readonly Queue<MusicTrack> waiting = new(), others = new();
    private readonly HashSet<string> asked = [];

    public void Add(IEnumerable<MusicTrack> songs)
    {
        foreach (var song in songs) if (Similarity.Artist(song).Length > 0) waiting.Enqueue(song);
    }

    /// <summary>The first song whose artist was not asked about yet; once all were, the other songs of those artists.
    /// It stays next until <see cref="Asked"/> or <see cref="Postpone"/>.</summary>
    public MusicTrack? Next()
    {
        while (waiting.TryPeek(out var song))
        {
            if (!asked.Contains(Similarity.Artist(song))) return song;
            others.Enqueue(waiting.Dequeue());
        }
        return others.TryPeek(out var other) ? other : null;
    }

    public void Asked(MusicTrack song)
    {
        asked.Add(Similarity.Artist(song));
        Take(song);
    }

    /// <summary>The request failed: ask about another song first, so one the server cannot answer never stops the radio.</summary>
    public void Postpone(MusicTrack song) => Take(song)?.Enqueue(song);

    private Queue<MusicTrack>? Take(MusicTrack song)
    {
        foreach (var queue in new[] { waiting, others })
            if (queue.TryPeek(out var first) && ReferenceEquals(first, song)) { queue.Dequeue(); return queue; }
        return null;
    }
}
