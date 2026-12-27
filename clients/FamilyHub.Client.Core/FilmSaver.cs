using System.Diagnostics;
using System.Net;
using System.Text.Json;

namespace FamilyHub.Client.Core;

public sealed record FilmSaverOptions
{
    /// <summary>The signed-in connection, or null while there is none.</summary>
    public required Func<FamilyHubApi?> Api { get; init; }
    /// <summary>wifi, cellular or unknown.</summary>
    public required Func<string> Connection { get; init; }
    public required Func<bool> MobileData { get; init; }
    public required Func<string, long> FreeBytes { get; init; }
    public TimeSpan Poll { get; init; } = TimeSpan.FromSeconds(3);
    public TimeSpan Turn { get; init; } = TimeSpan.FromSeconds(20);
    public TimeSpan ServerPoll { get; init; } = TimeSpan.FromSeconds(60);
}

/// <summary>
/// Saves films to this device, one after another. A film arrives as the small pieces the server also streams, and each piece
/// stays once it is complete, so a lost connection or a closed app costs a few seconds of film at most.
/// </summary>
public sealed class FilmSaver : IDisposable
{
    public const long FullHd = 8_000_000, SmallOriginal = 15_000_000, Reserve = 500_000_000;
    private readonly FilmSaverOptions options;
    private readonly SavedFilmStore store;
    private readonly List<SavedFilm> films;
    private readonly object gate = new();
    private readonly SemaphoreSlim wake = new(0, 1);
    private readonly CancellationTokenSource closed = new();
    private CancellationTokenSource? current;
    private SavedFilm? active;

    public event Action? Changed;
    /// <summary>Film seconds saved per second, from the last minutes. The first guess is what the server converts.</summary>
    public double Speed { get; private set; } = 5;

    public FilmSaver(SavedFilmStore store, FilmSaverOptions options, double speed = 0)
    {
        (this.store, this.options) = (store, options);
        if (speed is > 0.05 and < 500) Speed = speed;
        films = store.Load();
    }

    public void Start() => _ = Task.Run(RunAsync);
    public IReadOnlyList<SavedFilm> Films { get { lock (gate) return films.ToArray(); } }
    public SavedFilm? Find(string key) { lock (gate) return films.FirstOrDefault(film => film.Key == key); }
    public bool Working { get { lock (gate) return films.Any(film => film.State is "queued" or "checking" or "turn" or "saving"); } }
    public (Stream Content, string Type)? Open(string key, string name) => store.Open(key, name);

    public SavedFilm Add(SavedFilm film)
    {
        film.Key = SavedFilmStore.KeyFor(film);
        lock (gate)
        {
            if (films.FirstOrDefault(other => other.Key == film.Key || film.Kind == "Movie" && other.Kind == "Movie"
                && film.Tmdb.Length > 0 && other.Tmdb == film.Tmdb) is { } known) return known;
            film.State = film.ItemId.Length > 0 ? "queued" : "server";
            store.Write(film);
            films.Add(film);
        }
        Notify();
        return film;
    }

    public void Pause(string key)
    {
        lock (gate)
        {
            if (films.FirstOrDefault(film => film.Key == key) is not { Ready: false } film) return;
            film.State = "paused";
            store.Write(film);
            if (film == active) current?.Cancel();
        }
        Notify();
    }

    public void Resume(string key)
    {
        lock (gate)
        {
            if (films.FirstOrDefault(film => film.Key == key) is not { State: "paused" or "failed" or "wifi" } film) return;
            film.State = film.ItemId.Length > 0 ? "queued" : "server";
            film.Error = "";
            store.Write(film);
        }
        Notify();
    }

    public void Delete(string key)
    {
        lock (gate)
        {
            if (films.FirstOrDefault(film => film.Key == key) is not { } film) return;
            films.Remove(film);
            if (film == active) current?.Cancel(); // the worker removes the folder once it let go of its files
            else store.Delete(film);
        }
        Notify();
    }

    public void SetDeleteAfterWatching(string key, bool value)
    {
        lock (gate)
        {
            if (films.FirstOrDefault(film => film.Key == key) is not { } film) return;
            film.DeleteAfterWatching = value;
            store.Write(film);
        }
        Notify();
    }

    /// <summary>Remembers where the film was left. Returns true when it was watched to the end and is gone from the device.</summary>
    public async Task<bool> WatchedAsync(string key, double position, bool closing)
    {
        if (Find(key) is not { } film || !double.IsFinite(position) || position < 0) return false;
        lock (gate)
        {
            film.Position = position;
            film.PositionPending = true;
            store.Write(film);
        }
        if (!closing) return false;
        await SendPositionAsync(film, closed.Token);
        var done = Watched(film);
        // A position the server has not heard yet stays with its film, or the server would never learn that it was watched.
        if (done && !film.PositionPending) Delete(key);
        else Notify();
        return done && !film.PositionPending;
    }

    /// <summary>The network or a setting changed: a waiting film may go on, or a running one has to stop.</summary>
    public void ConnectionChanged()
    {
        if (!Allowed) current?.Cancel();
        Wake();
    }

    private static bool Watched(SavedFilm film) => film.DeleteAfterWatching && film.Seconds > 0 && film.Position >= film.Seconds * .95;
    private bool Allowed => options.Connection() switch { "wifi" => true, "cellular" => options.MobileData(), _ => false };
    private void Wake() { try { wake.Release(); } catch (SemaphoreFullException) { } }
    private void Notify() { Changed?.Invoke(); Wake(); }

    private void Set(SavedFilm film, string state, string error = "")
    {
        lock (gate)
        {
            if (!films.Contains(film) || film.State == "paused" || film.State == state && film.Error == error) return;
            (film.State, film.Error) = (state, error);
            store.Write(film);
        }
        Changed?.Invoke();
    }

    private async Task RunAsync()
    {
        var token = closed.Token;
        var failures = 0;
        while (!token.IsCancellationRequested)
        {
            var delay = TimeSpan.FromMinutes(5);
            try
            {
                SavedFilm? next;
                bool waiting;
                lock (gate)
                {
                    next = films.FirstOrDefault(film => film.State is "queued" or "checking" or "turn" or "saving" or "wifi");
                    waiting = films.Any(film => film.State == "server");
                }
                if (options.Api() is { } api && options.Connection() != "unknown") await SendPositionsAsync(token);
                if (next is not null && !Allowed) { Set(next, "wifi"); next = null; }
                if (next is not null)
                {
                    if (options.Api() is null) delay = options.Poll;
                    else
                    {
                        await SaveAsync(next, token);
                        failures = 0;
                        delay = TimeSpan.Zero;
                    }
                }
                else if (waiting && options.Api() is { } library)
                {
                    delay = options.ServerPoll;
                    if (await FindArrivedAsync(library, token)) delay = TimeSpan.Zero;
                }
            }
            catch (OperationCanceledException) when (!token.IsCancellationRequested) { delay = TimeSpan.Zero; }
            catch (OperationCanceledException) { return; }
            catch (Exception error) when (error is HttpRequestException or FamilyHubApiException or FilmPieceException or IOException
                or InvalidDataException or JsonException or KeyNotFoundException or InvalidOperationException or ObjectDisposedException)
            {
                // The film keeps its pieces and goes on by itself; the wait grows to a minute while the server stays away.
                delay = TimeSpan.FromSeconds(Math.Min(60, options.Poll.TotalSeconds * Math.Pow(2, Math.Min(6, failures++))));
            }
            if (delay > TimeSpan.Zero)
                try { await wake.WaitAsync(delay, token); }
                catch (OperationCanceledException) { return; }
        }
    }

    private async Task SaveAsync(SavedFilm film, CancellationToken token)
    {
        var api = options.Api()!;
        using var stop = CancellationTokenSource.CreateLinkedTokenSource(token);
        lock (gate)
        {
            if (!films.Contains(film) || film.State == "paused") return;
            (active, current) = (film, stop);
        }
        string? ticket = null;
        try
        {
            ticket = await OpenSessionAsync(api, stop.Token);
            if (!await CheckAsync(api, film, ticket, stop.Token)) return;
            var playlist = await PrepareAsync(api, film, ticket, stop.Token);
            if (playlist is null) return;
            await CopyAsync(api, film, playlist, stop.Token);
            Set(film, "ready");
        }
        finally
        {
            lock (gate)
            {
                (active, current) = (null, null);
                film.SecondsLeft = null;
                if (!films.Contains(film)) store.Delete(film);
            }
            if (ticket is not null) await CloseSessionAsync(api, ticket);
            Changed?.Invoke();
        }
    }

    private static async Task<string> OpenSessionAsync(FamilyHubApi api, CancellationToken token) =>
        (await api.RequestJsonAsync<JsonElement>(HttpMethod.Post, "/api/movies/session", new { device = Guid.NewGuid().ToString("N") }, token, true))
            .GetProperty("media_ticket").GetString() ?? throw new InvalidDataException("The server gave no film ticket.");

    private static async Task CloseSessionAsync(FamilyHubApi api, string ticket)
    {
        using var timeout = new CancellationTokenSource(TimeSpan.FromSeconds(4));
        try
        {
            await api.RequestJsonAsync(HttpMethod.Post, "/api/movies/saves/done", new { }, timeout.Token, true);
            await api.RequestJsonAsync(HttpMethod.Post, "/api/movies/media/close", new { ticket }, timeout.Token, true);
        }
        catch (Exception error) when (error is HttpRequestException or FamilyHubApiException or OperationCanceledException or ObjectDisposedException) { }
    }

    private async Task<bool> CheckAsync(FamilyHubApi api, SavedFilm film, string ticket, CancellationToken token)
    {
        while (true)
        {
            var reply = await api.RequestJsonAsync<JsonElement>(HttpMethod.Post, "/api/movies/saves/check", new { item = film.ItemId, ticket }, token, true);
            switch (reply.GetProperty("state").GetString())
            {
                case "ready": return true;
                case "checking": Set(film, "checking"); await Task.Delay(options.Poll, token); break;
                case "waiting": Set(film, "turn"); await Task.Delay(options.Turn, token); break;
                default:
                    Set(film, "failed", reply.TryGetProperty("error", out var why) ? why.GetString() ?? "" : "");
                    return false;
            }
        }
    }

    private static Task<JsonElement> LibraryAsync(FamilyHubApi api, string ticket, string path, string query, object? payload, CancellationToken token) =>
        // Jellyfin's own names go out as written; the app's requests would turn them into camel case.
        api.RequestJsonAsync<JsonElement>(HttpMethod.Post, "/api/movies/library", new { ticket, path, query,
            payload = payload is null ? (JsonElement?)null : JsonSerializer.SerializeToElement(payload, payload.GetType()) }, token, true);

    private async Task<FilmPlaylist?> PrepareAsync(FamilyHubApi api, SavedFilm film, string ticket, CancellationToken token)
    {
        var prefix = "/api/movies/media/" + ticket;
        async Task<JsonElement> Ask(long bitrate, int? audio) => (await LibraryAsync(api, ticket, $"Items/{film.ItemId}/PlaybackInfo", "",
            FilmStream.Request(bitrate, audio), token)).GetProperty("result").GetProperty("MediaSources")[0];
        var source = await Ask(FullHd, null);
        var plan = FilmStream.Plan(source, film.AudioLanguage);
        source = await Ask(plan.Bitrate, plan.Audio);
        var address = source.TryGetProperty("TranscodingUrl", out var url) ? url.GetString() : null;
        if (address is null || address[0] != '/') throw new InvalidDataException("The server returned no film address.");
        address = prefix + address;
        var list = FilmPlaylist.Read(await api.ReadFilmTextAsync(Mark(address), token), address);
        if (!list.Complete)
        {
            address = list.Addresses[0];
            list = FilmPlaylist.Read(await api.ReadFilmTextAsync(Mark(address), token), address);
        }
        if (!list.Complete) throw new InvalidDataException("The server returned an unfinished film.");
        lock (gate)
        {
            // Pieces only fit together when they were cut at the same places.
            if (!film.Pieces.SequenceEqual(list.Lengths)) { store.ClearPieces(film); film.Pieces = list.Lengths; }
            film.Seconds = list.Lengths.Sum();
            film.Sound = plan.Sound;
            film.EstimatedBytes = (long)(film.Seconds * plan.Bytes);
            store.Write(film);
        }
        if (options.FreeBytes(store.Root) < film.ExpectedBytes - film.Bytes + Reserve)
        {
            Set(film, "failed", "There is not enough free space on this device.");
            return null;
        }
        var subtitles = new List<SavedSubtitle>();
        foreach (var (index, language, label) in FilmStream.Subtitles(source))
        {
            var name = $"subtitle-{index}.vtt";
            try
            {
                var text = await api.ReadFilmTextAsync(Mark($"{prefix}/Videos/{film.ItemId}/{source.GetProperty("Id").GetString()}/Subtitles/{index}/Stream.vtt"), token);
                await File.WriteAllTextAsync(Path.Combine(store.Folder(film), name), text, token);
                subtitles.Add(new(language, label, name));
            }
            catch (FilmPieceException) { } // one broken subtitle file does not stop the film
        }
        lock (gate) { film.Subtitles = subtitles; store.Write(film); }
        return list;
    }

    private static string Mark(string address) => address + (address.Contains('?') ? "&" : "?") + "fhSave=1";

    private async Task CopyAsync(FamilyHubApi api, SavedFilm film, FilmPlaylist playlist, CancellationToken token)
    {
        Set(film, "saving");
        var recent = new Queue<(long At, double Film)>();
        double copied = 0;
        var shown = 0L;
        for (var index = 0; index < playlist.Addresses.Count; index++)
        {
            var target = Path.Combine(store.Folder(film), SavedFilmStore.PieceName(index));
            if (File.Exists(target) && new FileInfo(target).Length > 0) continue;
            await CopyPieceAsync(api, playlist.Addresses[index], target, token);
            copied += playlist.Lengths[index];
            var now = Stopwatch.GetTimestamp();
            recent.Enqueue((now, copied));
            while (recent.Count > 2 && Stopwatch.GetElapsedTime(recent.Peek().At, now).TotalSeconds > 120) recent.Dequeue();
            lock (gate)
            {
                film.Bytes += new FileInfo(target).Length;
                film.SavedSeconds += playlist.Lengths[index];
                var span = Stopwatch.GetElapsedTime(recent.Peek().At, now).TotalSeconds;
                if (span >= 10) Speed = (copied - recent.Peek().Film) / span;
                film.SecondsLeft = Math.Max(0, film.Seconds - film.SavedSeconds) / Math.Max(Speed, .05);
            }
            if (Stopwatch.GetElapsedTime(shown, now).TotalSeconds < 1) continue;
            shown = now;
            Changed?.Invoke();
        }
        lock (gate) store.Count(film);
        if (film.SavedSeconds + .5 < film.Seconds) throw new IOException("Some pieces of the film are missing.");
    }

    private static async Task CopyPieceAsync(FamilyHubApi api, string address, string target, CancellationToken token)
    {
        for (var attempt = 0; ; attempt++)
        {
            using var response = await api.OpenFilmAsync(Mark(address), token);
            if (response.StatusCode == HttpStatusCode.OK)
            {
                await using (var output = new FileStream(target + ".part", FileMode.Create, FileAccess.Write, FileShare.None, 1 << 16, true))
                    await response.Content.CopyToAsync(output, token);
                var length = new FileInfo(target + ".part").Length;
                if (length == 0 || response.Content.Headers.ContentLength is { } expected && expected != length)
                    throw new IOException("A piece of the film arrived incomplete.");
                File.Move(target + ".part", target, true);
                return;
            }
            // The first piece after a pause has to be converted first, which can outlast one request.
            if (response.StatusCode != HttpStatusCode.BadGateway || attempt == 3) throw new FilmPieceException(response.StatusCode);
            await Task.Delay(TimeSpan.FromSeconds(1), token);
        }
    }

    /// <summary>Films the server was still downloading when they were chosen: start each one that reached the library.</summary>
    private async Task<bool> FindArrivedAsync(FamilyHubApi api, CancellationToken token)
    {
        var found = false;
        var ticket = await OpenSessionAsync(api, token);
        try
        {
            foreach (var film in Films.Where(film => film.State == "server"))
            {
                var query = "recursive=true&limit=30&fields=ProviderIds&includeItemTypes=" + Uri.EscapeDataString(film.Kind)
                    + "&searchTerm=" + Uri.EscapeDataString(film.Title);
                var page = (await LibraryAsync(api, ticket, "Items", query, null, token)).GetProperty("result");
                if (FilmStream.Match(page, film) is not { } id) continue;
                lock (gate)
                {
                    if (!films.Contains(film)) continue;
                    // The folder keeps its name, so a page that shows this film still knows it.
                    film.ItemId = id;
                    if (film.State == "server") film.State = "queued";
                    store.Write(film);
                }
                found = true;
            }
        }
        finally { await CloseSessionAsync(api, ticket); }
        if (found) Changed?.Invoke();
        return found;
    }

    private async Task SendPositionsAsync(CancellationToken token)
    {
        foreach (var film in Films.Where(film => film.PositionPending && film != active))
        {
            await SendPositionAsync(film, token);
            if (!film.PositionPending && film.Ready && Watched(film)) Delete(film.Key); // watched to the end without a connection
        }
    }

    private async Task SendPositionAsync(SavedFilm film, CancellationToken token)
    {
        if (options.Api() is not { } api || film.ItemId.Length == 0) return;
        var position = film.Position;
        try
        {
            var ticket = await OpenSessionAsync(api, token);
            try
            {
                foreach (var path in new[] { "Sessions/Playing", "Sessions/Playing/Stopped" })
                    await LibraryAsync(api, ticket, path, "", new { film.ItemId, MediaSourceId = film.ItemId.Replace("-", ""),
                        PositionTicks = (long)(position * 1e7), IsPaused = true, CanSeek = true, PlayMethod = "DirectPlay" }, token);
            }
            finally { await CloseSessionAsync(api, ticket); }
            lock (gate)
            {
                if (film.Position != position || !films.Contains(film)) return;
                film.PositionPending = false;
                store.Write(film);
            }
        }
        catch (Exception error) when (error is HttpRequestException or FamilyHubApiException or OperationCanceledException or JsonException
            or KeyNotFoundException or InvalidDataException or InvalidOperationException or ObjectDisposedException) { }
    }

    public void Dispose()
    {
        closed.Cancel();
        current?.Cancel();
    }
}
