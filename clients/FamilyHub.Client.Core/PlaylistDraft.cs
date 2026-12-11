namespace FamilyHub.Client.Core;

/// <summary>The songs of a playlist while it is being edited. Nothing reaches the server until the draft is saved.</summary>
public sealed class PlaylistDraft
{
    /// <summary>An entry of the saved playlist (Index and Entry set) or a song ticked in the editor (Song set).</summary>
    public sealed record Row(string Key, int? Index, PlaylistTrack? Entry, MusicTrack? Song)
    {
        public string? RecordingId => Entry is null ? Song?.Id : Entry.RecordingId;
    }

    private readonly List<Row> rows = [];
    private List<PlaylistTrack> saved = [];
    private HashSet<string> recordings = [];

    public IReadOnlyList<Row> Rows => rows;
    public bool Changed => rows.Count != saved.Count || rows.Where((row, i) => row.Index != i).Any();

    public void Load(MusicPlaylist? playlist)
    {
        saved = playlist?.Tracks ?? [];
        rows.Clear();
        rows.AddRange(saved.Select(Existing));
        Index();
    }

    public bool Contains(string recordingId) => recordings.Contains(recordingId);

    /// <summary>Ticking a song that was removed from the saved playlist brings the same entry back.</summary>
    public void Add(MusicTrack song)
    {
        if (Contains(song.Id)) return;
        var index = saved.FindIndex(entry => entry.RecordingId == song.Id);
        rows.Add(index >= 0 ? Existing(saved[index], index) : new("add-" + song.Id, null, null, song));
        Index();
    }

    public void RemoveRecording(string recordingId)
    {
        rows.RemoveAll(row => row.RecordingId == recordingId);
        Index();
    }

    public void Remove(string key)
    {
        rows.RemoveAll(row => row.Key == key);
        Index();
    }

    public bool Move(string key, int to)
    {
        var from = rows.FindIndex(row => row.Key == key);
        to = Math.Clamp(to, 0, Math.Max(0, rows.Count - 1));
        if (from < 0 || from == to) return false;
        var row = rows[from];
        rows.RemoveAt(from);
        rows.Insert(to, row);
        return true;
    }

    /// <summary>Applies this draft to a newer copy of the playlist: kept songs stay in the chosen order, removed songs stay
    /// removed, and songs another device added in the meantime go to the end.</summary>
    public void Rebase(MusicPlaylist playlist)
    {
        var previous = saved.Select(PlaylistSongs.EntryKey).ToList();
        var waiting = playlist.Tracks.Select((entry, index) => (Key: PlaylistSongs.EntryKey(entry), index))
            .GroupBy(item => item.Key).ToDictionary(group => group.Key, group => new Queue<int>(group.Select(item => item.index)));
        List<Row> next = [];
        foreach (var row in rows)
        {
            if (row.Entry is null) { next.Add(row); continue; }
            if (waiting.GetValueOrDefault(PlaylistSongs.EntryKey(row.Entry)) is { Count: > 0 } matches)
            {
                var index = matches.Dequeue();
                next.Add(Existing(playlist.Tracks[index], index));
            }
        }
        // What is left was removed here, or added elsewhere; only the second kind was unknown before.
        foreach (var key in previous)
            if (waiting.GetValueOrDefault(key) is { } removed) removed.Clear();
        next.AddRange(waiting.Values.SelectMany(left => left).Order().Select(index => Existing(playlist.Tracks[index], index)));
        saved = playlist.Tracks;
        rows.Clear();
        rows.AddRange(next);
        Index();
    }

    /// <summary>The server's form: the index of each kept entry, or a description of each added song.</summary>
    public List<object> ToTracks() => [.. rows.Select(row => row.Index is { } index ? (object)index
        : new { id = row.Song!.Id, title = Text(row.Song.Title), artist = Text(row.Song.Channel), duration = Math.Clamp(row.Song.Duration, 0, 86400) })];

    private static string Text(string value)
    {
        var clean = new string([.. value.Where(c => c >= ' ')]).Trim();
        return clean.Length == 0 ? "Unknown" : clean.Length > 300 ? clean[..300].Trim() : clean;
    }
    private static Row Existing(PlaylistTrack entry, int index) => new("saved-" + index, index, entry, null);
    private void Index() => recordings = rows.Select(row => row.RecordingId).OfType<string>().ToHashSet();
}
