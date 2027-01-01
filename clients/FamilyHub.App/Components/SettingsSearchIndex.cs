namespace FamilyHub.App.Components;

internal static class SettingsSearchIndex
{
    internal sealed record SettingsEntry(string Section, string Label, string Target, string Synonyms);

    internal static readonly (string Id, string Label, string Icon)[] SettingsCategories =
    [
        ("general", "General", "person"),
        ("music", "Music", "music"),
        ("movies", "Movies & TV", "film"),
        ("data", "Data", "device"),
        ("accounts", "Accounts", "link"),
        ("wordle", "Wordle", "wordle"),
        ("appearance", "Appearance", "sparkle"),
        ("storage", "Storage and downloads", "download"),
        ("about", "Server and updates", "info-circle"),
        ("server", "Server", "device")  // Administrators only; the list above hides it from everyone else.
    ];

    internal static readonly SettingsEntry[] SettingsSearchEntries =
    [
        new("general", "Language", "#settings-language", "English,Magyar"),
        new("general", "Game sounds", "#settings-game-sounds", "audio,mute,volume,Sudoku,Topple,Shapes"),
        new("general", "Phone notifications", "#phone-notices-test", "alerts,push,ntfy,shopping,messages"),
        new("general", "Change picture", "#profile-image-file", "avatar,photo,profile image"),
        new("general", "Display name", "#profile-display-name", "rename,username,profile name"),
        new("appearance", "Accent colour", "#appearance-theme input:checked,#appearance-theme input", "appearance,colour,color,theme,accent"),
        new("appearance", "Background effects", "#settings-theme-effects", "animation,motion,visual effects,theme"),
        new("music", "Spotify Premium", "#spotify-premium,#spotify-profile-choice", "subscription,account"),
        new("music", "Crossfade songs", "#crossfade-seconds", "fade,transition,mix"),
        new("music", "Even out song volume", "#settings-even-volume", "normalization,normalisation,loudness"),
        new("music", "Volume level", "#volume-level", "loud,quiet,normalisation"),
        new("music", "Data saver", "#settings-music-data-saver", "bandwidth,low quality,mobile data"),
        new("music", "Streaming on Wi-Fi", "#streaming-wifi", "audio quality,bitrate,wireless,wifi"),
        new("music", "Streaming on mobile data", "#streaming-mobile", "audio quality,bitrate,cellular"),
        new("music", "Open app settings", "#settings-battery", "samsung,battery,unrestricted,screen off"),
        new("music", "Show what I'm listening to on Discord", "#settings-discord", "presence,status"),
        new("music", "Pause history", "#settings-pause-history", "privacy,stop tracking,listening history"),
        new("music", "Clear listening history", "#clear-history", "delete,privacy,reset plays"),
        new("music", "Playback diagnostics", "#playback-diagnostics-refresh", "logs,timing,playback problems"),
        new("movies", "My screen", "#movie-screen", "resolution,display,4k,projector"),
        new("movies", "Background style", "#movie-background-style", "backdrop,wallpaper,appearance"),
        new("movies", "Preferred audio", "#movie-preferred-audio", "language,dubbing,soundtrack"),
        new("movies", "Backup audio", "#movie-backup-audio", "language,dubbing,fallback"),
        new("movies", "Preferred subtitles", "#movie-preferred-subtitles", "subtitle language,captions,cc"),
        new("movies", "Skip intros automatically", "#movie-auto-skip-intro", "opening,skip introduction"),
        new("movies", "Skip recaps automatically", "#movie-auto-skip-recap", "previously on,skip summary"),
        new("movies", "Play the next episode automatically", "#movie-auto-next", "autoplay,up next,credits"),
        new("movies", "Show the parental guide", "#movie-parental-guide", "age rating,content warning"),
        new("movies", "Chapter marks on the seek bar", "#movie-chapter-marks", "timeline,chapter markers,scrub"),
        new("movies", "Picture previews when seeking", "#movie-seek-pictures", "trickplay,thumbnail,scrubbing,timeline"),
        new("movies", "Preset colour", "#movie-home-background", "background,color,palette"),
        new("movies", "Layout preview", "#movie-layout-preview", "demo,example titles"),
        new("movies", "Play button colour", "#movie-play-colour", "gold,accent,resume"),
        new("movies", "Ratings on title pages", "#movie-ratings", "IMDb,Rotten Tomatoes,Metacritic,TMDB,episode scores"),
        new("movies", "New episode available", "#movie-notify-episodes", "notifications,alerts,new releases,continue watching"),
        new("movies", "Download ready", "#movie-notify-downloads", "notifications,alerts,requested titles"),
        new("data", "Streaming quality", "#movie-data-saver input:checked", "movies,bandwidth,data saver,bitrate"),
        new("data", "Movies & TV streamed on mobile data", "#movie-data-used", "usage,cellular,this month"),
        new("accounts", "Link or disconnect Trakt", "#trakt-link,#trakt-disconnect,#trakt-retry", "account,connect,unlink"),
        new("accounts", "Send what I watch", "#trakt-send,#trakt-link,#trakt-retry", "Trakt,scrobble,watch history"),
        new("accounts", "Access keys", "#access-key-new,#access-keys-retry", "Home Assistant,Siri,shortcut,API,token,voice"),
        new("wordle", "Results appear when everyone has finished.", "#wordle-settings-title", "Wordle,spoilers,privacy,boards"),
        new("storage", "Downloads", "#downloads-quality", "offline,audio quality,bitrate"),
        new("storage", "Music cache", "#cache-limit", "storage,space,cache size"),
        new("storage", "Wi-Fi-only downloads", "#settings-downloads-wifi", "cellular,mobile data,wireless,wifi"),
        new("about", "Change server", "#settings-change-server", "connection,address,url"),
        new("about", "Installed version", "#installed-app-version", "build,app version"),
        new("about", "Latest release", "#settings-app-update,#settings-update-status", "update,upgrade"),
        new("about", "Release history", "#settings-release-history", "changelog,what's new"),
        new("about", "One-tap updates", ".one-tap-option input", "shortcut,SideStore"),
        new("about", "Download updates in the background", "#settings-auto-update", "automatic updates,auto update,download"),
        new("server", "Current readings", "#health-refresh-current", "health,cpu,memory"),
        new("server", "History", "#health-refresh-history", "performance,server metrics"),
        new("server", "Automatic work", "#server-stats-refresh", "queues,workers"),
        new("server", "Seeding", "#seeding-refresh", "torrents,ratio,uploads"),
        new("server", "Artist mappings", "#artist-mappings-title", "artist aliases,identity")
    ];

    internal static bool MatchesSetting(string[] terms, string label, string synonyms) =>
        terms.All(term => label.Contains(term, StringComparison.OrdinalIgnoreCase) ||
            synonyms.Contains(term, StringComparison.OrdinalIgnoreCase));

    internal static string? MatchedSettingSynonym(string[] searchTerms, string label, string synonyms)
    {
        var terms = searchTerms.Where(term => !label.Contains(term, StringComparison.OrdinalIgnoreCase)).ToArray();
        return terms.Length == 0 ? null : string.Join(", ", synonyms.Split(',').Where(alias =>
            terms.Any(term => alias.Contains(term, StringComparison.OrdinalIgnoreCase))));
    }
}
