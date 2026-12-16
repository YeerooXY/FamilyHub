using FamilyHub.Client.Core;
using System.Text.Json;
using FamilyHub.App.Components;

namespace FamilyHub.App.Services;

/// <summary>
/// Runs song uploads for the whole app, so an upload keeps going when the editor or dialog that started it closes
/// (16 Dec 2026: leaving the playlist editor during an upload asked "Discard changes?" and would have stopped it).
/// One batch runs at a time. Files chosen through a page's browser file field can only be read while that page is
/// open; such a batch is marked <see cref="UploadBatch.BoundToPage"/> and its page keeps asking before it closes.
/// </summary>
public sealed class UploadQueue(MusicSession session)
{
    public UploadBatch? Current { get; private set; }
    public event Action? Changed;

    public bool Busy => Current is { Working: true };

    public UploadBatch Start(IReadOnlyList<LocalAudioFile> files, MusicPlaylist? playlist, string? newName, bool shared,
        bool boundToPage, bool showInAdditions, IReadOnlyDictionary<LocalAudioFile, string>? acceptedJobs = null)
    {
        if (Busy) throw new InvalidOperationException("Wait for the current upload to finish.");
        var batch = new UploadBatch(session, files, boundToPage, showInAdditions, acceptedJobs);
        batch.Changed += () => Changed?.Invoke();
        Current = batch;
        _ = batch.RunAsync(playlist, newName, shared);
        Changed?.Invoke();
        return batch;
    }

    /// <summary>Forgets a finished batch once its results were shown.</summary>
    public void Dismiss(UploadBatch batch)
    {
        if (!ReferenceEquals(Current, batch) || batch.Working) return;
        Current = null;
        Changed?.Invoke();
    }
}

public sealed class UploadBatch
{
    private readonly MusicSession session;
    private readonly Dictionary<LocalAudioFile, string> acceptedJobs;
    private readonly CancellationTokenSource lifetime = new();
    private readonly string identity;

    internal UploadBatch(MusicSession session, IReadOnlyList<LocalAudioFile> files, bool boundToPage, bool showInAdditions,
        IReadOnlyDictionary<LocalAudioFile, string>? accepted)
    {
        this.session = session;
        Files = files;
        BoundToPage = boundToPage;
        ShowInAdditions = showInAdditions;
        acceptedJobs = accepted?.ToDictionary() ?? [];
        identity = Identity;
    }

    public IReadOnlyList<LocalAudioFile> Files { get; }
    public bool BoundToPage { get; }
    public bool ShowInAdditions { get; }
    public HashSet<LocalAudioFile> Completed { get; } = [];
    public List<(string Name, string Reason)> Problems { get; } = [];
    public bool Working { get; private set; } = true;
    public bool Uploading { get; private set; }
    public bool Stopping { get; private set; }
    public bool StatusUnavailable { get; private set; }
    public bool ConnectionFailed { get; private set; }
    public int Percent { get; private set; }
    public string Status { get; private set; } = "";
    public string? CurrentName { get; private set; }
    public string? Error { get; private set; }
    public string? PlaylistKey { get; private set; }
    public string PlaylistName { get; private set; } = "";
    public int Remaining => Files.Count - Completed.Count;
    public bool Finished => Files.Count > 0 && Remaining == 0 && !Working;
    public IReadOnlyDictionary<LocalAudioFile, string> AcceptedJobs => acceptedJobs;
    public event Action? Changed;

    public void Stop() { if (Working && !Stopping) { Stopping = true; Raise(); } }

    /// <summary>The page that held the browser's file handles closed: those files can no longer be read.</summary>
    public void PageClosed() { if (BoundToPage) { Stopping = true; lifetime.Cancel(); } }

    private string Identity => session.Server + "\n" + session.User;
    private bool Current(FamilyHubApi api) => ReferenceEquals(api, session.Api) && identity == Identity;
    private void Raise() => Changed?.Invoke();

    internal async Task RunAsync(MusicPlaylist? playlist, string? newName, bool shared)
    {
        var token = lifetime.Token;
        var playlistFailures = 0;
        void SessionChanged() { if (identity != Identity) Stop(); }
        session.Changed += SessionChanged;
        try
        {
            if (session.Api is not { } api || !session.Connected) throw new InvalidOperationException("Reconnect to upload songs.");
            if (newName is not null)
            {
                Status = "Creating playlist...";
                Raise();
                await session.CreatePlaylistAsync(newName);
                if (!Current(api)) return;
                playlist = session.Playlists.LastOrDefault(p => p.Name == newName && p.CanEdit)
                    ?? throw new InvalidOperationException("The playlist could not be created.");
                if (!shared) await session.EditPlaylistAsync(playlist, new { shared = false });
            }
            if (playlist is not null) { PlaylistKey = playlist.OwnerId + ":" + playlist.Id; PlaylistName = playlist.Name; }
            foreach (var file in Files.ToArray())
            {
                if (Stopping || !Current(api)) break;
                CurrentName = file.Name;
                try
                {
                    LibraryAddition? job = null;
                    if (!acceptedJobs.TryGetValue(file, out var acceptedId))
                    {
                        Uploading = true; Percent = 0; Status = "Uploading song...";
                        Raise();
                        await using var stream = await file.OpenRead(token);
                        if (!Current(api)) break;
                        var response = await api.UploadAudioAsync(stream, file.Size, file.Name, "", "", "",
                            new Progress<DownloadProgress>(p => { Percent = (int)(p.Received * 100 / Math.Max(1, p.Total)); Raise(); }),
                            token, playlist, ShowInAdditions);
                        job = response.Deserialize<LibraryAdditionStatus>(FamilyHubApi.JsonOptions)?.Job
                            ?? throw new InvalidDataException("The server did not confirm the upload.");
                        acceptedJobs[file] = acceptedId = job.Id;
                        ConnectionFailed = false;
                        if (ShowInAdditions) session.ReportLibraryAddition(job);
                    }
                    Uploading = false;
                    Status = job?.Message ?? "Checking upload status...";
                    Raise();
                    if (job is null || job.Pending)
                    {
                        await foreach (var update in api.WatchJobStatusAsync<LibraryAdditionStatus>("/api/jobs/" + Uri.EscapeDataString(acceptedId), token))
                        {
                            if (!Current(api)) break;
                            job = update.Job;
                            StatusUnavailable = false;
                            Status = job.Message;
                            if (ShowInAdditions) session.ReportLibraryAddition(job);
                            Raise();
                        }
                    }
                    if (!Current(api)) break;
                    if (job is null || job.Pending) { StatusUnavailable = true; break; }
                    acceptedJobs.Remove(file);
                    StatusUnavailable = false;
                    if (!job.Saved && job.State != "done")
                        throw new InvalidOperationException(job.Message.Length > 0 ? job.Message : "The song could not be prepared.");
                    Completed.Add(file);
                    if (job.PlaylistError is not null) playlistFailures++;
                }
                catch (OperationCanceledException) { throw; }
                catch (Exception exception)
                {
                    if (exception is HttpRequestException or FamilyHubApiException { StatusCode: >= 500 })
                    {
                        if (acceptedJobs.ContainsKey(file)) StatusUnavailable = true;
                        else ConnectionFailed = true;
                        break;
                    }
                    Problems.Add((file.Name, exception switch
                    {
                        FamilyHubApiException { StatusCode: 404 } when acceptedJobs.ContainsKey(file) => "This upload status expired. Check the library before selecting this song again.",
                        FamilyHubApiException or InvalidOperationException => NoticeText.Error(exception, "The song could not be uploaded. Try again."),
                        _ => "Could not finish the upload. Check the connection and try again."
                    }));
                    if (acceptedJobs.ContainsKey(file) || !Current(api) || !session.Connected || exception is HttpRequestException) break;
                }
                finally { Uploading = false; }
            }
            if (Current(api)) await session.RefreshAsync(background: true);
            Status = Stopping ? "Upload stopped" : Remaining == 0 ? "Saved on server" : "Upload finished";
            if (playlistFailures > 0) Error = $"{playlistFailures} saved {(playlistFailures == 1 ? "song could" : "songs could")} not be added to the playlist. Add them from your library.";
        }
        catch (OperationCanceledException) { Status = "Upload stopped"; }
        catch (Exception exception) { Error = NoticeText.Error(exception, "The upload could not finish. Try again."); }
        finally
        {
            session.Changed -= SessionChanged;
            Working = Uploading = false;
            CurrentName = null;
            Raise();
        }
    }
}
