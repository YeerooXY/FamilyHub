using System.Text.Json;
using FamilyHub.App.Components;
using FamilyHub.Client.Core;
using Microsoft.Maui.Storage;

namespace FamilyHub.App.Services;

/// <summary>One song going into, or out of, one playlist.</summary>
public sealed record PlaylistChange(MusicTrack Track, string Key, string Playlist, bool Add);

/// <summary>What happened to one song. <see cref="Failed"/> holds the changes that were given up, with the reason.</summary>
public sealed record PlaylistSaveResult(MusicTrack Track, IReadOnlyList<string> Added, IReadOnlyList<string> Removed,
    IReadOnlyList<PlaylistChange> Failed, string? Error);

/// <summary>
/// Saves the choices made in Add to playlist after that dialog closed (owner, 23 Dec 2026). A song from search is stored on the
/// server first, which takes a minute or more, and the dialog used to stay locked for the next song meanwhile. Every song saves
/// on its own; the choices stay on the device until they are saved, so they continue after a restart or a lost connection.
/// </summary>
public sealed class PlaylistSaves
{
    private const int ConnectionTries = 6, OtherTries = 2;
    private readonly MusicSession session;
    private readonly object gate = new();
    private readonly HashSet<(string Owner, string Track)> running = [];
    private readonly Dictionary<string, PlaylistSaveResult> failures = [];
    // Two songs for one playlist must not send the same revision.
    private readonly SemaphoreSlim edits = new(1, 1);
    private List<PlaylistChange> pending = [];
    private string? owner;

    public PlaylistSaves(MusicSession session)
    {
        this.session = session;
        session.Changed += Follow;
        Follow();
    }

    public event Action? Changed;
    public event Action<PlaylistSaveResult>? Finished;

    public static string Key(MusicPlaylist playlist) => playlist.OwnerId + ":" + playlist.Id;
    private string Identity => session.Server + "\n" + session.User;
    private static string StorageKey(string identity) => "playlist-saves:" + identity;

    /// <summary>True while the song is being added, false while it is being removed, null when nothing is waiting.</summary>
    public bool? Waiting(string track, string playlist)
    {
        lock (gate) return pending.Find(change => change.Track.Id == track && change.Key == playlist)?.Add;
    }

    public PlaylistSaveResult? Failure(string track) { lock (gate) return failures.GetValueOrDefault(track); }

    public void Save(MusicTrack track, IReadOnlyCollection<(MusicPlaylist Playlist, bool Add)> choices)
    {
        if (choices.Count == 0) return;
        lock (gate)
        {
            failures.Remove(track.Id);
            foreach (var (playlist, add) in choices)
            {
                pending.RemoveAll(change => change.Track.Id == track.Id && change.Key == Key(playlist));
                pending.Add(new(track, Key(playlist), playlist.Name, add));
            }
            Store();
        }
        Changed?.Invoke();
        Follow();
    }

    /// <summary>Reads the choices of the signed-in person and starts every song that is not running yet.</summary>
    private void Follow()
    {
        List<string> start = [];
        string identity;
        lock (gate)
        {
            identity = Identity;
            if (owner != identity)
            {
                owner = identity;
                failures.Clear();
                pending = Load(identity);
            }
            if (pending.Count == 0 || !session.Connected || session.Api is null || string.IsNullOrEmpty(session.User) || session.Playlists.Count == 0) return;
            foreach (var track in pending.Select(change => change.Track.Id).Distinct())
                if (running.Add((identity, track))) start.Add(track);
        }
        foreach (var track in start) _ = RunAsync(identity, track);
    }

    private async Task RunAsync(string identity, string track)
    {
        List<string> added = [], removed = [];
        List<PlaylistChange> failed = [];
        MusicTrack? song = null;
        string? error = null;
        var tries = 0;
        try
        {
            while (Next(identity, track) is { } change)
            {
                song = change.Track;
                try
                {
                    await ApplyAsync(change);
                    tries = 0;
                    if (Drop(change)) (change.Add ? added : removed).Add(change.Playlist);
                }
                catch (Exception exception)
                {
                    if (identity != Identity) return;
                    var connection = exception is HttpRequestException or OperationCanceledException or ObjectDisposedException
                        or FamilyHubApiException { StatusCode: >= 500 };
                    // Follow starts the song again once the server answers.
                    if (!session.Connected) return;
                    if (++tries < (connection ? ConnectionTries : OtherTries))
                    {
                        await Task.Delay(TimeSpan.FromSeconds(connection ? Math.Min(60, 4 << tries) : 1));
                        continue;
                    }
                    error = NoticeText.Error(exception, "The playlist could not be saved. Try again.");
                    failed = GiveUp(track, change.Add);
                    tries = 0;
                }
                Changed?.Invoke();
            }
        }
        finally
        {
            PlaylistSaveResult? result = song is not null && added.Count + removed.Count + failed.Count > 0
                ? new(song, added, removed, failed, error) : null;
            lock (gate)
            {
                running.Remove((identity, track));
                if (failed.Count > 0 && identity == owner) failures[track] = result!;
            }
            if (identity == Identity)
            {
                Changed?.Invoke();
                if (result is not null) Finished?.Invoke(result);
            }
            Follow();
        }
    }

    private async Task ApplyAsync(PlaylistChange change)
    {
        var id = change.Track.Id;
        if (change.Add)
        {
            id = (await session.EnsureServerRecordingAsync(change.Track, CancellationToken.None, background: true, prefetch: true)).Id;
            if (!Holds(change)) return;
        }
        await edits.WaitAsync();
        try
        {
            while (true)
            {
                var playlist = session.Playlists.FirstOrDefault(p => p.CanEdit && Key(p) == change.Key)
                    ?? throw new InvalidOperationException("A selected playlist is unavailable. Reopen Add to playlist to see the current list.");
                var position = playlist.Tracks.FindLastIndex(row => row.RecordingId == id);
                if (change.Add)
                {
                    if (position < 0) await session.EditPlaylistAsync(playlist, new { add_source_id = id });
                    return;
                }
                if (position < 0) return;
                await session.EditPlaylistAsync(playlist, new { remove_index = position });
            }
        }
        finally { edits.Release(); }
    }

    private PlaylistChange? Next(string identity, string track)
    { lock (gate) return identity == owner && identity == Identity ? pending.Find(change => change.Track.Id == track) : null; }

    private bool Holds(PlaylistChange change) { lock (gate) return pending.Exists(row => ReferenceEquals(row, change)); }

    private bool Drop(PlaylistChange change)
    {
        lock (gate)
        {
            var held = pending.RemoveAll(row => ReferenceEquals(row, change)) > 0;
            if (held) Store();
            return held;
        }
    }

    private List<PlaylistChange> GiveUp(string track, bool add)
    {
        lock (gate)
        {
            var lost = pending.FindAll(change => change.Track.Id == track && change.Add == add);
            pending.RemoveAll(lost.Contains);
            Store();
            return lost;
        }
    }

    private void Store()
    {
        if (owner is null) return;
        if (pending.Count == 0) Preferences.Default.Remove(StorageKey(owner));
        else Preferences.Default.Set(StorageKey(owner), JsonSerializer.Serialize(pending, FamilyHubApi.JsonOptions));
    }

    private static List<PlaylistChange> Load(string identity)
    {
        try { return JsonSerializer.Deserialize<List<PlaylistChange>>(Preferences.Default.Get(StorageKey(identity), "[]"), FamilyHubApi.JsonOptions) ?? []; }
        catch (JsonException) { return []; }
    }
}
