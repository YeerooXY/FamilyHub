using System.Text.Json;

namespace FamilyHub.Client.Core;

/// <summary>What to ask the server for when a film is saved: the picture, one sound track and the text subtitles.</summary>
public static class FilmStream
{
    private static readonly Dictionary<string, string[]> Languages = new()
    {
        ["hu"] = ["hu", "hun", "hu-hu"], ["en"] = ["en", "eng", "en-us", "en-gb"]
    };

    public static object Request(long bitrate, int? audio)
    {
        object Limit(string property, long value) => new { Condition = "LessThanEqual", Property = property, Value = value.ToString(), IsRequired = true };
        var request = new Dictionary<string, object>
        {
            ["MaxStreamingBitrate"] = bitrate, ["SubtitleStreamIndex"] = -1, ["MaxAudioChannels"] = 2,
            ["EnableDirectPlay"] = false, ["EnableDirectStream"] = true, ["EnableTranscoding"] = true,
            ["DeviceProfile"] = new
            {
                Name = "FamilyHub saved film", MaxStreamingBitrate = bitrate,
                DirectPlayProfiles = Array.Empty<object>(),
                TranscodingProfiles = new[] { new { Type = "Video", Context = "Streaming", Protocol = "hls", Container = "ts",
                    VideoCodec = "h264", AudioCodec = "aac", MaxAudioChannels = "2" } },
                CodecProfiles = new[] { new { Type = "Video", Codec = "h264", Conditions = new[] { Limit("Height", 1080), Limit("Width", 1920) } } },
                SubtitleProfiles = new[] { new { Format = "vtt", Method = "External" } }
            }
        };
        if (audio is { } index) request["AudioStreamIndex"] = index;
        return request;
    }

    /// <summary>A small H.264 original keeps its own picture; everything else becomes 1080p at 8 Mbit/s.</summary>
    public static (long Bitrate, int? Audio, string Sound, double Bytes) Plan(JsonElement source, string language)
    {
        var streams = Streams(source);
        var video = streams.FirstOrDefault(stream => Text(stream, "Type") == "Video");
        var rate = Number(source, "Bitrate") ?? 0;
        var keeps = Text(video, "Codec") == "h264" && Number(video, "Height") <= 1080 && Number(video, "Width") <= 1920
            && rate is > 0 and <= FilmSaver.SmallOriginal;
        var limit = keeps ? FilmSaver.SmallOriginal : FilmSaver.FullHd;
        var audio = Audio(streams, language, Number(source, "DefaultAudioStreamIndex"));
        var track = streams.FirstOrDefault(stream => Text(stream, "Type") == "Audio" && Number(stream, "Index") == audio);
        return (limit, audio, Languages.Keys.FirstOrDefault(known => Is(track, known)) ?? "original", (keeps ? rate : FilmSaver.FullHd) / 8d);
    }

    private static int? Audio(List<JsonElement> streams, string language, long? standard)
    {
        var tracks = streams.Where(stream => Text(stream, "Type") == "Audio" && !Flag(stream, "IsExternal")).ToList();
        var wanted = tracks.Where(track => Is(track, language == "default" ? "en" : language)
            && !(Text(track, "Title") + Text(track, "DisplayTitle")).Contains("commentar", StringComparison.OrdinalIgnoreCase)).ToList();
        var chosen = wanted.FirstOrDefault(track => Number(track, "Index") == standard);
        if (chosen.ValueKind == JsonValueKind.Undefined) chosen = wanted.FirstOrDefault();
        return (int?)(Number(chosen, "Index") ?? standard ?? Number(tracks.FirstOrDefault(), "Index"));
    }

    /// <summary>The Hungarian and English text subtitles. A picture subtitle cannot be saved beside the film.</summary>
    public static IEnumerable<(int Index, string Language, string Label)> Subtitles(JsonElement source)
    {
        foreach (var track in Streams(source).Where(stream => Text(stream, "Type") == "Subtitle" && Flag(stream, "IsTextSubtitleStream") && !Flag(stream, "IsForced")))
            if (Languages.Keys.FirstOrDefault(language => Is(track, language)) is { } known && Number(track, "Index") is >= 0 and < 10000 and var index)
                yield return ((int)index, known, Text(track, "DisplayTitle"));
    }

    /// <summary>The library's id for a film that was chosen before it arrived.</summary>
    public static string? Match(JsonElement page, SavedFilm film)
    {
        if (!page.TryGetProperty("Items", out var items) || items.ValueKind != JsonValueKind.Array) return null;
        foreach (var item in items.EnumerateArray())
        {
            if (Text(item, "Type") != film.Kind || Text(item, "Id").Length == 0) continue;
            var tmdb = item.TryGetProperty("ProviderIds", out var ids) && ids.ValueKind == JsonValueKind.Object
                ? ids.EnumerateObject().FirstOrDefault(id => id.Name.Equals("tmdb", StringComparison.OrdinalIgnoreCase)).Value is
                    { ValueKind: JsonValueKind.String } value ? value.GetString() ?? "" : "" : "";
            var same = tmdb.Length > 0 && film.Tmdb.Length > 0 ? tmdb == film.Tmdb
                : Text(item, "Name").Equals(film.Title, StringComparison.CurrentCultureIgnoreCase)
                    && (film.Year is null || Number(item, "ProductionYear") is not { } year || year == film.Year);
            if (same) return Text(item, "Id");
        }
        return null;
    }

    private static List<JsonElement> Streams(JsonElement source) =>
        source.TryGetProperty("MediaStreams", out var streams) && streams.ValueKind == JsonValueKind.Array ? streams.EnumerateArray().ToList() : [];
    private static bool Is(JsonElement track, string language) =>
        Languages.TryGetValue(language, out var codes) && codes.Contains(Text(track, "Language").ToLowerInvariant());
    private static string Text(JsonElement item, string name) =>
        item.ValueKind == JsonValueKind.Object && item.TryGetProperty(name, out var value) && value.ValueKind == JsonValueKind.String ? value.GetString()! : "";
    private static bool Flag(JsonElement item, string name) =>
        item.ValueKind == JsonValueKind.Object && item.TryGetProperty(name, out var value) && value.ValueKind == JsonValueKind.True;
    private static long? Number(JsonElement item, string name) =>
        item.ValueKind == JsonValueKind.Object && item.TryGetProperty(name, out var value) && value.TryGetInt64(out var number) ? number : null;
}
