using System.Globalization;
using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using System.Text.RegularExpressions;

namespace FamilyHub.Client.Core;

public sealed record SavedSubtitle(string Language, string Label, string File);

/// <summary>One film kept on this device, or on its way here.</summary>
public sealed class SavedFilm
{
    /// <summary>The library's id. Empty while the server itself still downloads the film.</summary>
    public string ItemId { get; set; } = "";
    public string Title { get; set; } = "";
    public string Subtitle { get; set; } = "";
    public string Kind { get; set; } = "Movie";
    public int? Year { get; set; }
    public string Tmdb { get; set; } = "";
    public string AudioLanguage { get; set; } = "default";
    /// <summary>The language of the saved sound: hu, en, or original for any other.</summary>
    public string Sound { get; set; } = "original";
    public double Seconds { get; set; }
    public long EstimatedBytes { get; set; }
    /// <summary>server, queued, checking, turn, wifi, saving, paused, failed or ready.</summary>
    public string State { get; set; } = "queued";
    public string Error { get; set; } = "";
    public bool DeleteAfterWatching { get; set; } = true;
    public double Position { get; set; }
    /// <summary>The position on this device is newer than the one the server has.</summary>
    public bool PositionPending { get; set; }
    public DateTime Added { get; set; } = DateTime.UtcNow;
    /// <summary>The length in seconds of each video piece.</summary>
    public List<double> Pieces { get; set; } = [];
    public List<SavedSubtitle> Subtitles { get; set; } = [];

    // Counted from the files, so an interrupted save never claims more than it has.
    [System.Text.Json.Serialization.JsonIgnore] public long Bytes { get; internal set; }
    [System.Text.Json.Serialization.JsonIgnore] public double SavedSeconds { get; internal set; }
    [System.Text.Json.Serialization.JsonIgnore] public double? SecondsLeft { get; internal set; }
    [System.Text.Json.Serialization.JsonIgnore] public string Key { get; internal set; } = "";
    [System.Text.Json.Serialization.JsonIgnore] public bool Ready => State == "ready";

    /// <summary>The size the finished film will have: measured from the pieces that arrived, estimated before that.</summary>
    [System.Text.Json.Serialization.JsonIgnore]
    public long ExpectedBytes => Ready ? Bytes : SavedSeconds >= 120 && Seconds > SavedSeconds
        ? (long)(Bytes / SavedSeconds * Seconds) : Math.Max(EstimatedBytes, Bytes);
}

/// <summary>The films of one profile on this device: a folder for each, with small video pieces and the subtitles.</summary>
public sealed partial class SavedFilmStore
{
    public string Root { get; }

    public SavedFilmStore(string profileRoot)
    {
        Root = Path.Combine(profileRoot, "films");
        Directory.CreateDirectory(Root);
    }

    public static string KeyFor(SavedFilm film) => Convert.ToHexString(SHA256.HashData(Encoding.UTF8.GetBytes(
        film.ItemId.Length > 0 ? "item:" + film.ItemId.ToLowerInvariant().Replace("-", "")
            : $"tmdb:{film.Kind}:{film.Tmdb}:{film.Title}:{film.Year}"))).ToLowerInvariant()[..32];

    public string Folder(SavedFilm film) => Path.Combine(Root, film.Key);
    public static string PieceName(int index) => index.ToString("D5", CultureInfo.InvariantCulture) + ".ts";

    public List<SavedFilm> Load()
    {
        var films = new List<SavedFilm>();
        foreach (var folder in Directory.EnumerateDirectories(Root))
        {
            try
            {
                var film = JsonSerializer.Deserialize<SavedFilm>(File.ReadAllText(Path.Combine(folder, "film.json")));
                if (film is null || !KeyName().IsMatch(Path.GetFileName(folder))) continue;
                film.Key = Path.GetFileName(folder);
                Count(film);
                if (film.Ready && film.SavedSeconds < film.Pieces.Sum()) film.State = "queued";
                else if (film.State is "checking" or "turn" or "wifi" or "saving") film.State = "queued";
                films.Add(film);
            }
            catch (Exception error) when (error is IOException or JsonException or UnauthorizedAccessException) { }
        }
        return films.OrderBy(film => film.Added).ToList();
    }

    public void Write(SavedFilm film)
    {
        if (film.Key.Length == 0) film.Key = KeyFor(film);
        Directory.CreateDirectory(Folder(film));
        var target = Path.Combine(Folder(film), "film.json");
        File.WriteAllText(target + ".tmp", JsonSerializer.Serialize(film));
        File.Move(target + ".tmp", target, true);
    }

    public void Count(SavedFilm film)
    {
        long bytes = 0;
        double seconds = 0;
        for (var index = 0; index < film.Pieces.Count; index++)
        {
            var file = new FileInfo(Path.Combine(Folder(film), PieceName(index)));
            if (!file.Exists || file.Length == 0) continue;
            bytes += file.Length;
            seconds += film.Pieces[index];
        }
        film.Bytes = bytes;
        film.SavedSeconds = seconds;
    }

    public void ClearPieces(SavedFilm film)
    {
        if (!Directory.Exists(Folder(film))) return;
        foreach (var file in Directory.EnumerateFiles(Folder(film), "*.ts")) File.Delete(file);
        film.Bytes = 0;
        film.SavedSeconds = 0;
    }

    public void Delete(SavedFilm film)
    {
        if (KeyName().IsMatch(film.Key) && Directory.Exists(Folder(film))) Directory.Delete(Folder(film), true);
    }

    /// <summary>A file the player asks for as /fh-film/key/name, or null when it is not one of a film's own files.</summary>
    public (Stream Content, string Type)? Open(string key, string name)
    {
        if (!KeyName().IsMatch(key)) return null;
        var folder = Path.Combine(Root, key);
        if (name == "index.m3u8")
        {
            try
            {
                var film = JsonSerializer.Deserialize<SavedFilm>(File.ReadAllText(Path.Combine(folder, "film.json")));
                return film is null ? null : (new MemoryStream(Encoding.UTF8.GetBytes(Playlist(film))), "application/vnd.apple.mpegurl");
            }
            catch (Exception error) when (error is IOException or JsonException or UnauthorizedAccessException) { return null; }
        }
        if (!FileName().IsMatch(name)) return null;
        try
        {
            return (new FileStream(Path.Combine(folder, name), FileMode.Open, FileAccess.Read, FileShare.Read | FileShare.Delete),
                Path.GetExtension(name) == ".ts" ? "video/mp2t" : "text/vtt");
        }
        catch (Exception error) when (error is IOException or UnauthorizedAccessException) { return null; }
    }

    public static string Playlist(SavedFilm film)
    {
        var text = new StringBuilder("#EXTM3U\n#EXT-X-VERSION:3\n#EXT-X-PLAYLIST-TYPE:VOD\n#EXT-X-MEDIA-SEQUENCE:0\n#EXT-X-TARGETDURATION:")
            .Append((int)Math.Ceiling(film.Pieces.DefaultIfEmpty(1).Max())).Append('\n');
        for (var index = 0; index < film.Pieces.Count; index++)
            text.Append("#EXTINF:").Append(film.Pieces[index].ToString("0.000000", CultureInfo.InvariantCulture)).Append(",\n")
                .Append(PieceName(index)).Append('\n');
        return text.Append("#EXT-X-ENDLIST\n").ToString();
    }

    [GeneratedRegex("^[0-9a-f]{32}$")] private static partial Regex KeyName();
    [GeneratedRegex(@"^(?:\d{5}\.ts|subtitle-\d{1,4}\.vtt)$")] private static partial Regex FileName();
}

/// <summary>The addresses and lengths in a playlist from the server.</summary>
public sealed record FilmPlaylist(List<string> Addresses, List<double> Lengths, bool Complete)
{
    public static FilmPlaylist Read(string text, string address)
    {
        if (!text.StartsWith("#EXTM3U", StringComparison.Ordinal)) throw new InvalidDataException("The server did not return a film.");
        var from = new Uri(new Uri("https://server.invalid/"), address);
        List<string> addresses = [];
        List<double> lengths = [];
        double length = 0;
        foreach (var line in text.Split('\n').Select(line => line.Trim()).Where(line => line.Length > 0))
        {
            if (line.StartsWith("#EXTINF:", StringComparison.Ordinal))
                double.TryParse(line[8..].Split(',')[0], NumberStyles.Float, CultureInfo.InvariantCulture, out length);
            if (line[0] == '#') continue;
            var target = new Uri(from, line);
            if (target.Host != "server.invalid" || !target.AbsolutePath.StartsWith("/api/movies/media/", StringComparison.Ordinal))
                throw new InvalidDataException("The server returned an unexpected film address.");
            addresses.Add(target.PathAndQuery);
            lengths.Add(length);
        }
        if (addresses.Count == 0) throw new InvalidDataException("The server returned an empty film.");
        return new(addresses, lengths, text.Contains("#EXT-X-ENDLIST", StringComparison.Ordinal));
    }
}
