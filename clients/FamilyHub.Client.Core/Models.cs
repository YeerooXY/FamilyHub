using System.Text.Json.Serialization;

namespace FamilyHub.Client.Core;

internal sealed record RecordingJobResponse(RecordingJob Job);

public sealed record RecordingJob
{
    public string Id { get; init; } = "";
    [JsonPropertyName("source_id")] public string? SourceId { get; init; }
    public string State { get; init; } = "";
    public string Phase { get; init; } = "";
    public string? Message { get; init; }
    public bool Saved { get; init; }
    [JsonPropertyName("stream_url")] public string? StreamUrl { get; init; }
    [JsonPropertyName("fallback_stream_url")] public string? OriginalStreamUrl { get; init; }
    [JsonPropertyName("windows_preview_ready")] public bool? WindowsPreviewReady { get; init; }
    [JsonIgnore] public bool Active => State is "queued" or "running";

    public MusicTrack? PlayableStream(MusicTrack track, bool windows, bool retry)
    {
        if (SourceId != track.Id || State == "cancelled") return null;
        var hls = !windows || WindowsPreviewReady != false ? StreamUrl : null;
        var original = OriginalStreamUrl;
        var preferOriginal = retry && track.PlaybackVersion == "preview-hls";
        if (preferOriginal && !string.IsNullOrEmpty(original))
            return track with { StreamUrl = original, PlaybackVersion = "preview-source" };
        if (!string.IsNullOrEmpty(hls)) return track with { StreamUrl = hls, PlaybackVersion = "preview-hls" };
        return string.IsNullOrEmpty(original) ? null : track with { StreamUrl = original, PlaybackVersion = "preview-source" };
    }
}

public sealed record MusicTrack : IJsonOnDeserializing
{
    private string? url = "";

    [JsonPropertyName("id")] public string Id { get; init; } = "";
    [JsonPropertyName("url")] public string Url { get => url ?? ""; init => url = value; }
    void IJsonOnDeserializing.OnDeserializing() => url = null;

    internal MusicTrack WithLibraryLinks()
    {
        if (!Saved || !FamilyHubApi.IsLibraryRecordingId(Id)) return this;
        return this with
        {
            Url = url ?? (Id.Length == 11 ? "https://www.youtube.com/watch?v=" + Id : ""),
            DownloadUrl = $"/api/library/{Id}/download",
            PlaybackInfoUrl = $"/api/library/{Id}/playback-info"
        };
    }
    /// <summary>A song known by name only. The server finds its recording when it is about to play.</summary>
    [JsonIgnore] public bool IsDeezerSuggestion => Id.StartsWith("deezer:", StringComparison.Ordinal) || Id.StartsWith("spotify:", StringComparison.Ordinal);
    [JsonPropertyName("title")] public string Title { get; init => field = value ?? ""; } = "";
    [JsonIgnore] public string DisplayTitle => SongTitles.Display(Title, Channel);
    public static string CompactTitle(string title) => SongTitles.Display(title);

    // Saved search results can carry a null channel; the screens read text (12 Dec 2026).
    [JsonPropertyName("channel")] public string Channel { get; init => field = value ?? ""; } = "";
    [JsonPropertyName("cover_url")] public string CoverUrl { get; init; } = "";
    [JsonPropertyName("library_album")] public string LibraryAlbum { get; init; } = "";
    [JsonPropertyName("genre")] public string Genre { get; init; } = "";
    [JsonPropertyName("playback_gain_db")] public double? PlaybackGainDb { get; init; }
    [JsonPropertyName("lufs")] public double? Lufs { get; init; }
    [JsonPropertyName("true_peak")] public double? TruePeak { get; init; }
    [JsonPropertyName("loudness_lufs"), JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)]
    public double? LoudnessLufs { get => null; init => Lufs ??= value; }
    [JsonPropertyName("true_peak_db"), JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)]
    public double? TruePeakDb { get => null; init => TruePeak ??= value; }
    [JsonPropertyName("over_peak")] public bool OverPeak { get; init; }
    [JsonPropertyName("new"), JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingDefault)] public bool NewToListener { get; init; }
    [JsonPropertyName("batch"), JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)] public int? QuickPlayBatch { get; init; }
    [JsonPropertyName("duration")] public double Duration { get; init; }
    [JsonPropertyName("original_duration")] public double? OriginalDuration { get; init; }
    [JsonPropertyName("source_start")] public double? SourceStart { get; init; }
    [JsonPropertyName("source_end")] public double? SourceEnd { get; init; }
    [JsonPropertyName("bpm")] public int? Bpm { get; init; }
    [JsonPropertyName("key")] public string? Key { get; init; }
    [JsonPropertyName("key_name")] public string? KeyName { get; init; }
    [JsonPropertyName("saved")] public bool Saved { get; init; }
    [JsonPropertyName("quality")] public TrackQuality? Quality { get; init; }
    [JsonPropertyName("added_at")] public string? AddedAt { get; init; }
    [JsonPropertyName("preparing")] public bool Preparing { get; init; }
    [JsonPropertyName("download_url")] public string DownloadUrl { get; init; } = "";
    [JsonPropertyName("download_size")] public long DownloadSize { get; init; }
    [JsonPropertyName("download_sha256")] public string DownloadSha256 { get; init; } = "";
    [JsonPropertyName("download_extension")] public string DownloadExtension { get; init; } = "";
    [JsonIgnore] public bool NeedsDownloadMetadata => string.IsNullOrEmpty(DownloadSha256) || string.IsNullOrEmpty(DownloadExtension);
    [JsonPropertyName("playback_info_url")] public string PlaybackInfoUrl { get; init; } = "";
    // Signed link a player can stream without the sign-in cookie; only sent with playback-info.
    [JsonPropertyName("stream_url")] public string StreamUrl { get; init; } = "";
    [JsonPropertyName("playback_source_sha256")] public string PlaybackSourceSha256 { get; init; } = "";
    [JsonPropertyName("playback_version")] public string PlaybackVersion { get; init; } = "";
    [JsonPropertyName("listening_version")] public string ListeningVersion { get; init; } = "";
}

/// <summary>A song's lyrics: state is synced, plain, instrumental or none. Synced line times are playback seconds.</summary>
public sealed record SongLyrics
{
    [JsonPropertyName("state")] public string State { get; init; } = "none";
    [JsonPropertyName("lines")] public List<LyricLine> Lines { get; init; } = [];
    [JsonPropertyName("text")] public string Text { get; init; } = "";
}

public sealed record LyricLine
{
    [JsonPropertyName("t")] public double Time { get; init; }
    [JsonPropertyName("text")] public string Text { get; init; } = "";
}

public sealed record HomeRadioShortcut
{
    [JsonPropertyName("key")] public string Key { get; init; } = "";
    [JsonPropertyName("label")] public string Label { get; init; } = "";
    [JsonPropertyName("track_ids")] public List<string> TrackIds { get; init; } = [];
}

public sealed record MusicPlaylist
{
    [JsonPropertyName("description")] public string Description { get; init; } = "";
    [JsonPropertyName("cover_url")] public string CoverUrl { get; init; } = "";
    [JsonPropertyName("cover_sha256")] public string CoverSha256 { get; init; } = "";
    [JsonPropertyName("id")] public string Id { get; init; } = "";
    [JsonPropertyName("name")] public string Name { get; init; } = "";
    [JsonPropertyName("revision")] public int Revision { get; init; }
    [JsonPropertyName("owner_id")] public string OwnerId { get; init; } = "";
    [JsonPropertyName("owner_name")] public string OwnerName { get; init; } = "";
    [JsonPropertyName("can_edit")] public bool CanEdit { get; init; }
    [JsonPropertyName("can_manage_authors")] public bool CanManageAuthors { get; init; }
    [JsonPropertyName("co_authors")] public List<string> CoAuthors { get; init; } = [];
    [JsonPropertyName("can_delete")] public bool CanDelete { get; init; }
    [JsonPropertyName("shared")] public bool Shared { get; init; }
    [JsonPropertyName("radio")] public bool Radio { get; init; }
    // An album opened from Albums and played: kept for its downloads, listed only once saved (12 Dec 2026).
    [JsonPropertyName("album_view")] public bool AlbumView { get; init; }
    [JsonPropertyName("home_album")] public string HomeAlbum { get; init => field = value ?? ""; } = "";
    [JsonPropertyName("url")] public string SourceUrl { get; init; } = "";
    [JsonPropertyName("tracks")] public List<PlaylistTrack> Tracks { get; init; } = [];
}

public sealed record PlaylistTrack
{
    [JsonPropertyName("position"), JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)] public int? Position { get; init; }
    [JsonPropertyName("album")] public string Album { get; init; } = "";
    [JsonPropertyName("added_at")] public string? AddedAt { get; init; }
    [JsonPropertyName("added_by")] public string? AddedBy { get; init; }
    [JsonPropertyName("title")] public string Title { get; init; } = "";
    [JsonPropertyName("artist")] public string Artist { get; init; } = "";
    [JsonPropertyName("duration")] public double Duration { get; init; }
    [JsonPropertyName("source_id")] public string? SourceId { get; init; }
    [JsonPropertyName("spotify_uri")] public string SpotifyUri { get; init; } = "";
    [JsonPropertyName("match")] public MusicTrack? Match { get; init; }
    [JsonPropertyName("state")] public string State { get; init; } = "unmatched";
    [JsonIgnore] public string? RecordingId => string.IsNullOrEmpty(SourceId) ? Match?.Id : SourceId;
}

public sealed record DownloadProgress(long Received, long Total);

public sealed record ListenerProfile
{
    [JsonPropertyName("id")] public string Id { get; init; } = "";
    [JsonPropertyName("name")] public string Name { get; init; } = "";
    [JsonPropertyName("color")] public string Color { get; init; } = "";
    [JsonPropertyName("image_url")] public string ImageUrl { get; init; } = "";
    [JsonPropertyName("image_sha256")] public string ImageSha256 { get; init; } = "";
    [JsonPropertyName("requires_password")] public bool RequiresPassword { get; init; }
    [JsonPropertyName("needs_password_setup")] public bool NeedsPasswordSetup { get; init; }
}

public sealed record ListenerPreferences
{
    [JsonPropertyName("listening_history_paused")] public bool ListeningHistoryPaused { get; init; }
    [JsonPropertyName("volume")] public double Volume { get; init; } = 1;
    [JsonPropertyName("shuffle")] public bool Shuffle { get; init; }
    [JsonPropertyName("auto_dj")] public bool AutoDj { get; init; } = true;
    [JsonPropertyName("volume_level")] public string VolumeLevel { get; init; } = "normal";
    [JsonPropertyName("crossfade_seconds")] public int CrossfadeSeconds { get; init; } = 6;
    [JsonPropertyName("repeat_mode")] public string RepeatMode { get; init; } = "off";
    [JsonPropertyName("spotify_subscribed"), JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)] public bool? SpotifySubscribed { get; init; }
}

public sealed record ProfileConnection
{
    [JsonPropertyName("family_profiles")] public bool FamilyProfiles { get; init; }
    [JsonPropertyName("profiles")] public List<ListenerProfile> Profiles { get; init; } = [];
    [JsonPropertyName("csrf_token")] public string CsrfToken { get; init; } = "";
}

public sealed record ProfileSelection
{
    [JsonPropertyName("server_health_admin")] public bool ServerHealthAdmin { get; init; }
    [JsonPropertyName("movies_enabled")] public bool MoviesEnabled { get; init; }
    [JsonPropertyName("profile")] public ListenerProfile Profile { get; init; } = new();
    [JsonPropertyName("preferences")] public ListenerPreferences Preferences { get; init; } = new();
    [JsonPropertyName("csrf_token")] public string CsrfToken { get; init; } = "";
}

public sealed class FamilyHubApiException(string message, int statusCode, bool staleSession = false) : Exception(message)
{
    public int StatusCode { get; } = statusCode;
    public string? ErrorCode { get; init; }
    public bool RequiresSignIn => StatusCode == 401 || staleSession;
    public TimeSpan? RetryAfter { get; init; }
}

public sealed record SearchPage
{
    [JsonPropertyName("complete")] public bool Complete { get; init; } = true;
    public static void AppendNew(List<MusicTrack> shown, IEnumerable<MusicTrack> incoming)
    {
        var ids = shown.Select(t => t.Id).ToHashSet();
        shown.AddRange(incoming.Where(t => ids.Add(t.Id)));
    }
    [JsonPropertyName("results")] public List<MusicTrack> Tracks { get; init; } = [];
    [JsonPropertyName("next_offset")] public int? NextOffset { get; init; }
}

public sealed record PlaybackResume
{
    [JsonPropertyName("track_ids")] public List<string> TrackIds { get; init; } = [];
    [JsonPropertyName("index")] public int Index { get; init; }
    [JsonPropertyName("position")] public double Position { get; init; }
    [JsonPropertyName("shuffle"), JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)] public bool? Shuffle { get; init; }
    [JsonPropertyName("repeat_mode"), JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)] public string? RepeatMode { get; init; }
    [JsonPropertyName("autoplay"), JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)] public bool? Autoplay { get; init; }
    /// <summary>The queue never ends: whichever device plays it keeps adding songs.</summary>
    [JsonPropertyName("radio"), JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingDefault)] public bool Radio { get; init; }
    /// <summary>Places in the list that hold songs the listener queued; they play first, in order. Only sent between devices.</summary>
    [JsonPropertyName("queued"), JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)] public List<int>? Queued { get; init; }
    /// <summary>Names for songs the other device may not know. Only sent between devices.</summary>
    [JsonPropertyName("songs"), JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)] public List<PlaybackDeviceTrack>? Songs { get; init; }
    [JsonPropertyName("updated_at")] public long UpdatedAt { get; init; }
    [JsonIgnore] public bool IsValid => TrackIds is { Count: > 0 and <= 1000 } && Index >= 0 && Index < TrackIds.Count
        && double.IsFinite(Position) && Position >= 0 && Position <= 86400
        && TrackIds.All(id => id is not null && System.Text.RegularExpressions.Regex.IsMatch(id, "^(?:[A-Za-z0-9_-]{11}|local-[0-9a-f]{16})$"));
}
