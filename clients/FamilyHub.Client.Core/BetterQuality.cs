using System.Text.Json.Serialization;

namespace FamilyHub.Client.Core;

public sealed record TrackQuality(string? Codec, [property: JsonPropertyName("bitrate_kbps")] int? BitrateKbps,
    bool Lossless, string? Source)
{
    [JsonIgnore]
    public string? Format => Codec?.Trim().ToLowerInvariant() switch
    {
        "opus" => "Opus",
        "flac" => "FLAC",
        "mp3" => "MP3",
        "aac" => "AAC",
        "vorbis" => "Vorbis",
        "alac" => "ALAC",
        "wav" => "WAV",
        "pcm" => "PCM",
        { } codec when codec.StartsWith("pcm_", StringComparison.Ordinal) => "PCM",
        "wavpack" => "WavPack",
        "ape" => "APE",
        "tta" => "TTA",
        "shorten" => "Shorten",
        "mlp" => "MLP",
        "truehd" => "TrueHD",
        _ => Source == "youtube" ? "YouTube" : null
    };

    [JsonIgnore] public bool ShowBitrate => !Lossless && Format is not (null or "YouTube") && BitrateKbps is > 0;
    // Owner, 11 Dec 2026: lossless copies read UHD and Opus copies (128 kbps or close) read HD; the exact format
    // and bitrate stay in the accessible name and tooltip.
    [JsonIgnore] public string? Badge => Lossless && Format is not null ? "UHD" : Format == "Opus" ? "HD"
        : ShowBitrate ? $"{Format} {BitrateKbps}" : Format;
    [JsonIgnore] public string AccessibleNameKey => Lossless ? "Lossless {0}" : ShowBitrate ? "Lossy {0} {1} kbps" : "Lossy {0}";
}

public sealed record BetterQualityJob(
    string Id,
    [property: JsonPropertyName("source_id")] string SourceId,
    string Title,
    string State,
    int? Percent,
    [property: JsonPropertyName("retry_after")] DateTimeOffset? RetryAfter,
    [property: JsonPropertyName("new_source_id")] string? NewSourceId,
    string? Reason)
{
    [JsonIgnore] public bool Active => State is "searching" or "found" or "downloading" or "swapping";
    [JsonIgnore] public bool BlocksStart => Active || State == "done" || !string.IsNullOrEmpty(NewSourceId)
        || State == "no_release" && RetryAfter > DateTimeOffset.UtcNow;
}

public sealed partial class FamilyHubApi
{
    private sealed record BetterQualityStart(BetterQualityJob Job);
    private sealed record BetterQualityList(List<BetterQualityJob> Jobs);

    public async Task<BetterQualityJob> StartBetterQualityAsync(string sourceId, CancellationToken token)
    {
        if (!IsLibraryRecordingId(sourceId)) throw new ArgumentException("Invalid recording identifier.", nameof(sourceId));
        return (await RequestJsonAsync<BetterQualityStart>(HttpMethod.Post, $"/api/library/{sourceId}/better-quality",
            cancellationToken: token)).Job;
    }

    public async Task<List<BetterQualityJob>> GetBetterQualityAsync(CancellationToken token) =>
        (await RequestJsonAsync<BetterQualityList>(HttpMethod.Get, "/api/library/better-quality",
            cancellationToken: token, background: true)).Jobs;
}
