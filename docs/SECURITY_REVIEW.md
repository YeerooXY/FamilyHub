# FamilyHub security review

Task 8 covers `codex-downloads`, app version 1.1.0. The review used local source, temporary workspaces, mocked upstream services and browser fixtures.

## Findings

| Severity | Status | Location | Impact and fix or recommendation |
| --- | --- | --- | --- |
| High | Fixed | `music_web/__init__.py:500`, `:523`, `:560`, `:609` | A tailnet client could select a FamilyHub administrator or linked movie viewer without a credential. Both selection paths now require a profile password for these identities. Protected sessions use a newly issued server-side ID and end on expiry, logout or restart. Older passwordless cookies cannot restore a protected identity. The tests cover both selection paths, rate limits and session replay. |
| High | Fixed | `clients/FamilyHub.App/Services/AppUpdater.cs:27`, `clients/FamilyHub.Client.Core/PublicAppReleases.cs:45` | A compromised mirror could advertise its own executable package and matching hash. The installer now checks official GitHub metadata at install time, rejects same-version and older releases, and permits the Windows mirror only for identical version, digest and length. Downloads follow only approved HTTPS asset redirects. Windows and Android check the actual bytes before extraction or installer handoff. Portable tests cover altered metadata, altered bytes, downgrade and blocked redirects. |
| Medium | Fixed | `music_web/files.py:250`, `:302`, `:507` | A member could select another passwordless profile and read its private files or manage its private share links. Family-mode **Your files** and private link management now require a password-protected profile. Shared files remain accessible to signed-in family profiles. The tests cover access to both spaces and existing private share links. |
| Medium | Fixed | `music_web/movie/movies.py:126`, `:138`, `:171`, `music_web/__init__.py:974` | A non-admin could see the movie download queue, a configured download member could start downloads, and any profile could see server work details. Download access now requires both administrator membership and the movie download allowlist. Both `/api/server/` routes require an administrator. The separate signed-in Leaderboard route omits host and worker details. Duplicate Seerr account mappings fail closed. Tests verify member denial, admin access, shared leaderboard access and upstream call boundaries. **Owner decision, 15 December 2026:** the download allowlist alone lets a linked profile start downloads and read the download queue; listing is the owner's grant. Movie audio routes and seeding controls still require an administrator. |
| Medium | Fixed | `music_web/movie/movie_media.py:69`, `:114`, `:148`, `:164`, `clients/FamilyHub.App/wwwroot/movies.js:67` | A Jellyfin access token was returned to the app and added to video and subtitle URLs. A party that obtained one of those URLs could reuse the Jellyfin account token. FamilyHub now keeps it server-side, sends it to Jellyfin in an authorization header and strips it from JSON and HLS URLs. Movie API requests require the issuing FamilyHub session and CSRF. Media grants expire after eight hours at most and stop working on view close or when the issuing session ends. Tests cover scoped routes, separate sessions, HLS rewriting and revocation. |
| Medium | Fixed | `music_web/files.py:132`, `:175`, `:182`, `:244`, `:562` | A linked private-space root could direct operations outside the intended folder. A shared folder owner could delete somebody else's descendants or erase their ownership on rename. Stale links could resolve to a replacement under the old name. Files checks root and component links, preserves descendant ownership on rename, checks ownership before recursive delete and revokes old-path shares. Share redemption rechecks expiry under the store lock. HEAD probes preserve one-time downloads. Tests cover these cases with temporary folders and local clients. |
| Medium | Fixed | `music_web/__init__.py:351`, `:446`, `music_web/feedback.py:39`, `music_web/files.py:515`, `:522` | Rejected host and origin checks could log a share URL, and activity labels could retain a pasted credential-bearing URL. Logs now use fixed endpoint names and error types and redact URLs and credential fields from activity text. Share pages send the origin only as the referrer, and attachments omit it. Logs and link headers have regression tests. |
| Medium | Fixed | `music_web/__init__.py:657`, `:3317`, `music_web/http_limits.py:19`, `music_web/movie/movie_youtube_downloads.py:82` | Large non-upload bodies could consume Waitress buffers before route validation. A movie transfer could run indefinitely or fill the downloads volume. Waitress applies limits before reading bodies and retains separate allowances for feedback attachments and explicit uploads. Flask bounds JSON reads and rate-limits audio uploads. The movie worker bounds queue size, runtime and transfer space, preserves a free-space reserve and removes staging files at completion or failure. Tests cover fixed-length and chunked bodies, transfer cancellation and cleanup. |
| Medium | Fixed | `music_web/__init__.py:171`, `:2936`, `music_web/movie/movies.py:46`, `music_web/movie/movie_search.py:49`, `:290` | Some fixed-host requests followed redirects before validating the destination. A redirect could cause an unintended internal request or forward provider credentials. Artwork, Navidrome sign-in, Gemini and Wordle requests refuse redirects. Service configuration URLs are parsed, and movie thumbnails are restricted to known YouTube image hosts. Tests cover artwork redirect refusal and normal provider fixtures. |
| Medium | Fixed | `clients/FamilyHub.Client.Core/FileDownload.cs:7`, `music_web/files.py:44`, `scripts/music-intake.py:1236`, `:1245` | Concurrent device downloads could overwrite a pre-existing copy. File names could contain reserved Windows names or start with a hyphen. The device creates downloads exclusively and removes partial files on failure. The server validates names and applies the existing input protocol and format allowlists to FFmpeg trimming. Portable tests cover concurrent saves and invalid names. Python tests cover safe intake filenames and path checks. |
| Medium | Fixed | `clients/FamilyHub.App/MainPage.xaml.cs:288`, `:344`, `clients/FamilyHub.App/wwwroot/movies.js:728` | Broad WebView navigation checks and an unchecked JavaScript link fallback could expose the interop surface or open an unexpected URL. Navigation stays on MAUI's local app origin. Android file, content and mixed-content access are disabled. Windows host objects are disabled. Both link paths accept canonical HTTPS YouTube watch links. Builds and browser fixtures cover the affected app paths. |
| High | Fixed | `docs/NEW_SERVER.md:22` | The setup guide granted a named SSH key unrestricted passwordless root access. The guide now requires owner verification of a temporary key, applies OpenSSH key restrictions and keeps privileged setup under owner control. Review the guide against any existing passwordless grant during migration. |
| Medium | Fixed | `compose.playback.yaml:9`, `compose.acquisition.yaml:9`, `compose.acquisition.vpn.yaml:6` | A compromised service could use a writable image filesystem or unnecessary default capabilities. Playback containers now use read-only root filesystems and bounded temporary storage. Acquisition services drop capabilities they do not need for their published ports and normal responsibilities. The VPN retains `NET_ADMIN` and `/dev/net/tun`. Compose configuration was validated locally. Container startup and media imports still need a disposable Linux environment. |
| Low | Open | `music_web/__init__.py:523`, `:541`, `music_web/profiles.py:98` | Ordinary profiles still support trusted-network selection and profile creation. A family member can act as another ordinary profile, including editing its personal music state. Set passwords for profiles that need individual privacy. Restrict tailnet membership and consider requiring owner approval for creating profiles. |
| Low | Open | `music_web/playlist/public_playlists.py:82`, `:226`, `scripts/music-intake.py:704` | Spotify's browser and provider extractors process responses from their providers. A provider compromise could widen their outbound traffic. Initial URLs are canonical and Spotify API replay blocks redirects. Isolate acquisition traffic from the LAN and tailnet using an egress policy that permits the providers and media CDNs. |
| Low | Open | `music_web/__init__.py:392`, `music_web/files.py:218`, `:533` | Music stream and file share URLs are bearer credentials. Proxy access logs, history, clipboard managers or recipients can retain these URLs. Exclude ticket paths and queries from logs and use the shortest useful share expiry. For stricter music revocation, bind music tickets to a live session and verify device reconnect and background playback. |
| Low | Open | `music_web/__main__.py:28`, `music_web/files.py:97`, `:191` | Waitress buffers explicit uploads before Flask validates their sessions. Authenticated transfers retain size and disk checks. Use a separate upload spool with a filesystem quota and proxy-level concurrent upload limits if the tailnet includes untrusted devices. Set a per-space `FILES_QUOTA` where appropriate. |
| Low | Open | `music_web/files.py:132`, `music_web/__init__.py:2950` | Files and the library assume trusted local writers. A process with concurrent write access to those roots can race filesystem checks. Limit write permissions to the service and approved importers. If unrelated local users need write access, consider descriptor-relative operations with no-follow semantics. |
| Low | Open | `clients/FamilyHub.App/Platforms/Android/MainActivity.cs:62`, `clients/FamilyHub.App/Platforms/iOS/Info.plist:1`, `clients/FamilyHub.App/Components/FilesView.razor:160` | Android 13 and later hide recent-task screenshots. Manual screenshots, other platform previews and copied share URLs can still expose displayed data. Decide whether to mask private views in app switchers and mark copied share links sensitive where the OS supports it. |
| Low | Open | `clients/FamilyHub.App/Services/AppUpdater.cs:72`, `:102`, `docs/IOS_PRIVATE_INSTALL.md:1` | Windows trusts GitHub's TLS and asset digest. Android adds OS package signature and downgrade enforcement. iOS hands off to SideStore, which controls the source and re-signs the IPA. Consider Authenticode or a pinned release-signing key for Windows, keep the Android signing key stable and confirm SideStore uses the official source. |
| Low | Open | `docs/MOBILE_MUSIC.md:109`, `docs/SERVER_HEALTH.md:27`, `compose.acquisition.yaml:27` | The live unit and acquisition image startup behavior sit outside this checkout. Test the systemd settings and image-specific read-only filesystems below on a disposable Debian environment before rollout. |

## Deployment restart notice

`POST /api/server/restart-notice` checks the configured host and origin, accepts direct loopback requests, rejects forwarded requests, rate-limits attempts, and bounds the JSON body and delay. The deploy script reads the existing server signing secret from its protected config or secret file and sends a purpose-bound HMAC over the timestamp, nonce and delay. Proofs expire after 30 seconds and accepted nonces cannot be replayed. This endpoint uses the proof in place of session and CSRF credentials. The script sends it directly without following redirects or logging credentials.

The announcement lives in memory for two minutes. Signed-in playback check-ins receive only the remaining delay. Existing authentication and CSRF checks still protect playback check-ins.

## Profile password setup

1. Use the stable ID shown by the local profile list or in `STATE_DIR/.family-profiles.json`. When `STATE_DIR` is unset, use `WORKSPACE/.family-profiles.json`. Add a distinct passphrase for each administrator, each Jellyfin-linked viewer and any profile that uses **Your files**.
2. Generate a Werkzeug password hash on a trusted machine. This command prompts for the password without echoing it or placing it in shell history.

   ```sh
   python -c 'from getpass import getpass; from werkzeug.security import generate_password_hash; print(generate_password_hash(getpass("Profile password: ")))'
   ```

3. Store the hash in the protected JSON loaded through `FAMILYHUB_MUSIC_CONFIG`, for example `"PROFILE_PASSWORD_HASHES": {"profile-id": "<generated hash>"}`. The server owner and service account need read access. The client asks for the passphrase when selecting this profile.
4. Roll out the server and native apps together. Earlier apps cannot send profile passwords or use the new movie gateway. Verify admin sign-in, ordinary profile selection and private-file access after restart. Revoke Jellyfin tokens issued to older clients if their URLs may have been retained in logs.

### Requiring a password for every profile

Set `"REQUIRE_PROFILE_PASSWORDS": true` in `FAMILYHUB_MUSIC_CONFIG` (default `false`) to require a password on every family profile, including newly created profiles. Profiles that already have a hash in `PROFILE_PASSWORD_HASHES` or `.profile-passwords.json` keep signing in with their existing password. Profiles without a stored hash show the create-password screen and must choose a password of at least 8 characters before starting a session.

Rollout notes:

- Set the server owner and administrator passwords first, either in `PROFILE_PASSWORD_HASHES` before restarting or by signing in to those profiles immediately after enabling the flag.
- Turning `REQUIRE_PROFILE_PASSWORDS` on signs everyone out until they sign in with or create a password. Existing browser and app cookies for profiles without a password hash stop working on restart, so each client returns to the profile list and the create-password card.

## Route authentication and CSRF

The host check applies to every request. Unsafe methods require a matching `Origin` or same-origin `Referer`, followed by Flask-WTF CSRF validation. `POST /api/share/<secret>/download` uses the share credential, optional password and origin check because recipients have no FamilyHub session. Cookies use `Secure`, `HttpOnly` and `SameSite=Lax`. Profile selection rotates the session ID and CSRF token. Ordinary passwordless family profiles can be restored after a restart under the trusted-network model. Legacy Navidrome sign-in requires a password and also rotates the session.

| Routes without a FamilyHub session | Access and purpose |
| --- | --- |
| `GET /api/access-keys/mine`, `GET /api/playback/devices`, `GET /api/playback/devices/<device_id>/queue`, `GET /api/playback/handoff/<command_id>`, `GET /api/playback/find`, `GET /api/artwork/<source_id>`, `POST /api/playback/control`, `POST /api/playback/play` | A program such as Home Assistant can send an access key instead of a session (`Authorization: Bearer fhk_…`). See "Access keys" below. |
| `GET, POST /login` | Browser sign-in and profile selection. POST requires CSRF and the password when the selected account requires one. |
| `GET /static/<path:filename>` | Browser assets. Browser-disabled mode removes access to this route. |
| `GET /api/connect` | Family-mode bootstrap returns public profile labels and provides CSRF. |
| `POST /api/profiles` | Adds an ordinary family profile within the profile limit. Requires CSRF and a creation rate limit. |
| `POST /api/profile/select` | Establishes a profile session. Requires CSRF and the configured password for protected profiles. Eight wrong passwords for a profile, or thirty in all, close this for the rest of five minutes; right ones do not count. |
| `GET /api/profile-images/<owner_key>/<digest>.jpg` | Versioned avatar for the family profile picker. |
| `GET /api/app-updates/<platform>`, `GET /api/app-updates/<platform>/<digest>` | Update metadata and packages before profile selection in family mode. Installers verify publisher metadata independently. |
| `GET /api/share/<secret>`, `GET, POST /api/share/<secret>/download` | Public recipients need the random share credential, plus the link password if configured. Expiry, revocation and download count apply. |
| `GET /api/play/<game>/<code>` | Public page for a shared free-play puzzle. It needs no sign-in, checks only the game name and the code's shape, is rate limited per address, sends no referrer and is not cached, and shows no names or puzzle contents; the code is read only by the signed-in app. |
| `GET, HEAD, OPTIONS /api/movies/media/<ticket>/<path:resource>` | Video, HLS and subtitles use a limited grant tied to a live session. The HTTP player can fetch with the grant alone. |
| `GET, HEAD /api/jobs/<job_id>/media/<asset>`, `GET, HEAD /api/library/<source_id>/download`, `GET, HEAD /api/library/<source_id>/playback-source/<digest>`, `GET, HEAD /api/library/<source_id>/playback/<digest>/audio.m4a`, `GET, HEAD /api/library/<source_id>/playback/<digest>/audio.opus` | Music playback and download use a signed, path-bound music ticket or an active session where the route permits it. The playback-source route always requires a ticket and matching digest. |

Administrator checks also apply to catalogue edits, undo, bulk resolutions, report management and source-quality administration, artist mappings, feedback inbox and status, and listening history for other profiles. Files scope access to the profile, the uploader or an administrator as appropriate. Playlist access follows ownership, co-author and share rules. Movie search, requests and releases apply their Jellyfin, Seerr and release mappings and allowlists.

`POST /api/movies/subtitle` requires a mapped Movies profile, a session-bound media grant, CSRF and a per-profile rate limit. It accepts `en` and `hu`. The server reads the video path from Jellyfin, publishes without replacing existing subtitles, and uses the server's Jellyfin key only for the item refresh when that key is configured.

`GET /api/movies/subtitle/sync` uses a live Movies grant for the current profile and session to look up the item through Jellyfin. It returns timing methods and job states, with a per-profile polling limit. `POST /api/movies/subtitle/sync` uses the same media grant, bounded JSON, CSRF and rate-limit checks as subtitle downloads. Only canonical English and Hungarian sidecars in the movie and TV library roots can be synced. The worker times one subtitle at a time and at low priority. It opens the video without following links, reads the index of an MKV file with bounded reads, restricts FFmpeg to local files and known formats, and atomically replaces the original after checking its file identity.

`POST /api/movies/download` keeps the download allowlist, CSRF and rate-limit checks. The server remembers which profile asked for a release, by its torrent hash or name, until the import. The library relay marks canonical sidecars while continuing to strip paths. Torrent sidecar inputs use bounded reads from regular files opened without following links. The worker runs OCR from private staging with a memory and a time limit and publishes sidecars without replacing existing files.

Film and series downloads are checked for fakes. A film without a home release in the film database is not sent to the download client for its first 180 days. The import reads the file list of every torrent in the `familyhub` category every two minutes, also while it downloads, and deletes a torrent that holds a program or a script. A film's video has to open and last at least 45% of the film's known length before it reaches the library. Refused releases are remembered by hash, left out of later searches and shown to the person who asked. The checks are in `music_web/movie/release_safety.py`. They do not look inside archives (`7z` accepts one plain video only), they do not scan a video for harmful content, and a download of a program for another part of FamilyHub would need its own rules.

Automatic subtitles and sound run without a route of their own, with the server's Jellyfin key, and read titles only below the movie and TV roots. They change a subtitle only when FamilyHub's own record beside the video says that a release up to 3.7.1 timed it or that its timing never finished, and only when the new times surely fit. A private tracker is used only for the profiles in `MOVIE_DOWNLOADS.dubs`, within the limits of `restricted_indexers`. Torrent links go to the configured Prowlarr address alone and never into a log, a torrent file is limited to 4 MB and parsed before qBittorrent gets it, and errors are logged as their type and place, because their text can hold a key. FamilyHub deletes only downloads it started itself. RAR volumes are read by `7z` as separate low-priority processes; an archive has to hold exactly one plain video, it is written from the program's output to a file FamilyHub names itself, and paths inside the archive are ignored.

Movie audio routes require an active FamilyHub session, administrator membership and a profile on the movie downloads allowlist. Mutations use bounded JSON and CSRF. Starting a job also checks the media grant against the issuing session. Server-side source IDs resolve within the completed downloads and imports roots. Jellyfin supplies the destination through the server-side movie session. The worker opens media through no-follow descriptors, restricts FFmpeg and FFprobe to local files and known formats, and runs one batch at a time. Job history stays in `STATE_DIR`. Source deletion checks both stored file identities and probes the published audio again.

`POST /api/movies/audio-sources` requires CSRF, a session-bound media grant and the existing administrator, allowlist and rate-limit checks. The initial request reads the target metadata through the viewer's Jellyfin session. Results contain source IDs, relative names and stream metadata. Each response probes at most four files.

`GET /api/movies/source-icon/<indexer_id>` answers only for configured indexer IDs and profiles with release search. The server fetches the site's favicon from the indexer's Prowlarr base URL without forwarding client data, accepts raster icons up to 64 KB (SVG is refused), caches them on disk for 30 days and answers 404 on any failure.

`GET /api/movies/related` keeps the mapped-profile and rate-limit checks. Filtered film records carry only TMDB IDs, titles and years for matching against the viewer's library. The client displays those records only after verifying a library match through the existing Jellyfin lookup.

`GET /api/movies/ratings` answers mapped profiles only, validates IMDb and TMDB IDs, and makes one MDBList request per title through the server (the key never reaches the client). Results are cached for 7 days and a daily budget of 900 requests keeps the free tier safe; without a key or past the budget it returns an empty list. The answer also carries what each family profile gave the title. `POST /api/movies/ratings` requires a mapped profile and CSRF, takes one to five hearts for a film or a series, and writes them for the signed-in profile only; they are kept in the profiles file, which the nightly backup copies.

`GET /api/movies/person/<ident>` and `GET /api/movies/trailer` require a mapped movie profile, validate numeric TMDB IDs, and rate-limit lookups to the fixed TMDB host. Metadata is cached for seven days. Trailer results carry a validated YouTube video ID. Library cast matches and local trailers use the existing Jellyfin viewer grant. The media relay accepts bounded chapter and trickplay image paths and query values, forwards the grant's upstream header, and serves only supported raster types.

`POST /api/movies/notifications` requires a mapped profile, CSRF, bounded JSON and a per-profile rate limit. Episode checks require the current session's Jellyfin grant and use its Continue watching feed. Download checks use the mapped Seerr account and verify each request's owner. The response carries ready titles and a sync checkpoint. The device stores its own per-profile checkpoints and posts notifications through the operating system.

The `/api/trakt/*` routes act only on the signed-in profile's own Jellyfin user. They call the Jellyfin Trakt plugin with the server API key under a lock, return only the link state, the activation code and the fixed `https://trakt.tv/activate` address, and never return tokens. Link, poll, send and disconnect need CSRF (POST) and are rate limited. Every failed step logs its stage and exception type.

`GET /api/server/seeding` remains admin-only and reads the local torrent snapshot. The existing recorder timer applies the one-time share-limit backfill and sets limits on new movie and TV torrents. It sends validated hashes to the configured private qBittorrent endpoint through its cookie session with redirects disabled and bounded timeouts. The policy requires an explicit Stop action before writing limits. Recorder errors use fixed messages and keep credentials and upstream responses out of logs.

The recorder removes up to 20 torrents per run from the movie and TV categories after observing them stopped at a 2.0× ratio or 14 days of seeding. It commits each candidate to local SQLite history before posting its hash to qBittorrent with `deleteFiles=false`. This preserves the download files and imported library links. The read-only Seeding endpoint adds aggregate `finished.goal` and `finished.no_demand` counts for confirmed removals and uses qBittorrent's all-time counters for transfer totals. Failed requests leave the history and the next sample checks whether removal succeeded before retrying.

`POST /api/client-metrics` requires a signed-in profile and CSRF. It validates a 16 KB batch against the documented fields and allows six submissions per hour per profile. Retention covers 14 UTC days and up to 200 batches per day. Stored batches contain aggregate measurements, app platform and version, an install identifier and the receipt time. `GET /api/server/perf` requires an administrator and returns aggregate route timings and client groups. Server request metrics use Flask route templates and retain seven days of hourly buckets.

`GET /api/movies/collections` requires a mapped movie profile and a per-profile rate limit. It builds franchise groups from the local film index with no per-film network lookups and reads library ownership from a 60-second in-memory cache backed by the server's Jellyfin API key (redirects disabled) and local import state. `POST /api/movies/collections/request` requires a mapped movie profile, a configured Seerr account, CSRF, bounded JSON validation, the existing per-minute request rate limit, local collection membership, and a durable per-profile daily cap in `STATE_DIR`.

Read-only searches and stream preparation can populate caches and start bounded server work. Share download uses GET for passwordless recipients and consumes its allowance on redemption. GET and HEAD on the share landing page preserve that allowance. The inventory below lists Flask rules with GET's implicit HEAD and default OPTIONS omitted.

## Access keys

A person makes an access key in Settings, under Accounts, and gives it to a program that controls the music of their profile. `music_web/access_keys.py` makes it from 32 random bytes, answers it once, and stores its SHA-256 with a name, the day it was made and the day it was last used in `.access-keys.json` (part of the nightly backup). A profile holds at most ten keys. Listing, making and removing them needs a signed-in session with CSRF; a key cannot manage keys.

The guard checks a key after the host and the body limit, and before anything else. It acts for the key's profile and never falls back to a cookie sent along. It opens only the eight routes in the first row above (`ROUTES`); every other route answers 403. A wrong or removed key answers 401, and so does a key whose profile is gone or lacks a password the server requires. A request with a key needs no `Origin` header and no CSRF token: both guard against another site using a browser's cookie, and another site does not know the key. A request with a key does not count as that person being online. `POST /api/playback/play` and `GET /api/playback/find` read the library, the playlists this profile can see and its listening history (to choose between equal names), are rate limited per profile, and search YouTube only for a song or artist the library lacks. Removing a key in Settings ends its access with the next request.

## Implementation checks

- **Files and audio.** Share secrets come from 32 random bytes and SQLite stores the SHA-256 digest. Optional share passwords use Werkzeug hashes. File downloads force `application/octet-stream` and attachment disposition. Revisions, content hashes and real-path checks govern library and artwork reads. Audio uploads feed FFmpeg restricted formats and local protocols.
- **Network and subprocesses.** Request paths choose fixed hosts or configured services. Parsed URLs and canonical provider IDs feed argument lists, with `--ignore-config` and end-of-options markers for yt-dlp URL arguments. Search text stays inside a search argument. Known Python HTTP fetches use timeouts and bounded response reads. Prowlarr receives only an indexer result reference bound to the profile. Search and release lookup have per-profile limits, and server queues and worker lanes have separate capacity limits.
- **Data and rendering.** Request data uses bounded JSON and structured validation. SQLite queries bind values, including path prefixes. Jinja and Razor encode displayed text. `MarkupString` in `MusicIcon.razor:3` reads fixed SVG shapes. `movie-releases.js:129` inserts a static template. Titles and subtitle cues enter text nodes, including text decoded from HTML entities. Dynamic imports use packaged paths. The app has no custom incoming `postMessage` handlers. The MAUI bridge runs in the local app context. External tabs use `noopener noreferrer`.
- **Native network and storage.** Android disables backup and cleartext. iOS uses default ATS restrictions. The Android launcher is exported for the launcher intent. The playback service is private. The app uses outbound SideStore links and has no incoming custom deep-link handler. The client retains profile passwords, cookies and CSRF values in memory. Preferences hold server and profile IDs, cached state and playback settings. HTTPS and normal certificate validation apply to FamilyHub and release downloads. Clipboard reads, copy and share follow explicit UI actions.
- **Host and containers.** Waitress binds to loopback behind Tailscale Serve. The checked-in Compose files use loopback publishing, `no-new-privileges`, and no privileged containers or Docker socket mounts. Playback mounts state and cache paths explicitly. Acquisition images still have writable root filesystems for entrypoint and supervisor setup.
- **Server state.** `STATE_DIR` holds profile and playback state, listening and catalogue data, playlist and discovery caches, verified-audio stamps, the Files database, feedback and activity logs. Without it, these entries use `WORKSPACE` and the Files database uses `FILES_ROOT`. Shared file contents stay under `FILES_ROOT`, and native update packages stay under `WORKSPACE/.app-updates`. Restrict service state, migration archives and any `STATE_BACKUP_DIR` snapshots to authorized accounts. See [Server operations](SERVER_OPERATIONS.md#small-state-on-the-system-disk) for migration and backup paths.

## Systemd hardening to validate on Debian

Keep the unit's unprivileged service account, `ProtectSystem=strict`, `PrivateDevices=yes`, `NoNewPrivileges=yes`, and narrow `ReadWritePaths=`. Test a drop-in with the following settings against music intake, movie playback, file uploads and hardware counters.

```ini
[Service]
ProtectHome=yes
PrivateTmp=yes
CapabilityBoundingSet=
AmbientCapabilities=
RestrictAddressFamilies=AF_UNIX AF_INET AF_INET6 AF_NETLINK
SystemCallArchitectures=native
SystemCallFilter=~@mount @module @raw-io @reboot @swap @obsolete @clock
```

Use `systemd-analyze verify` and `systemd-analyze security` on the disposable unit. Keep sysfs and proc entries needed by Server Health readable. Tailscale Serve reaches Waitress over loopback. A loopback and tailnet-only `IPAddressAllow=` policy requires a separate egress proxy or namespace for public YouTube, Spotify, Deezer, lyrics and metadata traffic. Verify DNS, public CDN access and tracker routing before applying such a policy. Test `read_only` for each acquisition image with writable `/run`, `/tmp` and configured state mounts as needed.

## Owner decisions

- Select which ordinary profiles need passwords and prepare hashes for admins, linked movie accounts and private Files users. Schedule the server and app update together.
- Decide how to isolate server-side acquisition egress and where to cap upload spool usage. Validate the systemd drop-in and Compose startup on disposable Debian.
- Verify Android installer handoff, native iOS playback and SideStore source on physical devices. Decide whether to add Windows package signing and broader screenshot protection.

Existing wording flagged during the review. The introduction in `docs/FILES.md` called Files “FamilyHub's own take on a family cloud drive, in the spirit of Nextcloud.” It now states the two storage options and how sharing works. The historical fixture note in `docs/MOVIES.md` identifies the track as the film's music-and-effects mix.

## Local verification

- Python discovery ran 701 tests with 37 skips. FFmpeg/FFprobe integrations and Windows symlink cases were among the skips. The new regression tests exercise session rotation and replay, route access, private file metadata, share expiry and ownership, range forwarding, HLS rewriting, upload limits, and log handling.
- The .NET client suite passed 962 checks. The server-work component fixture passed. Windows and Android builds passed, and nine Movies fixture suites passed in emulated Chromium or WebKit profiles.
- Compose validation checked playback, acquisition and the VPN overlay. The unit sandbox, container runtime, iOS native playback and device installer handoff remain deployment checks.
- After merging `rc-1.2.0`, the VM ran 710 Python tests. The route inventory, profile password and state migration checks passed. The run had three skips and three known baseline failures in tempo analysis and scratch quota. Three .NET test projects, the Windows and Android builds, and all 15 requested Playwright suites passed.

## Routes added for 2.1.1 and the 2.2.0 head start

- `/api/wordle/random` (family members): free play after the daily word. Returns one random answer word. The game is played on the device; nothing is saved and the daily puzzle is untouched.
- `/api/wordle/explanation/word` (family members): the meaning and picture of a free-play word, taken from the answer list only. It reveals nothing about a daily puzzle and saves nothing but the shared dictionary cache.
- `/api/wordle/practice-review` (family members): grades a finished free-play game for the suggested better words. It takes only a word from the answer list and up to six accepted guesses, answers with the review, and reveals nothing about a daily puzzle. With a 32-character hex game id it also stores the finished game for the signed-in profile (once per id), apart from the daily results.
- `/api/wordle/practice-stats` (family members): returns only the signed-in profile's free-play totals and last ten games.
- `/api/wordle/collection` (family members): returns the signed-in profile's own guessed words and two counts: words the family has guessed and the word list size. Other members' words are counted, never listed, and a special day's answer counts only after its day.
- `/api/phone-notices` (family members): shows a person the notification server's address and their own channel, and sends a test there. The channel's name is an HMAC of the profile with the server's secret, so nobody can guess it; whoever has it can read the messages, so it is never logged. Only FamilyHub's token may write. The ntfy server (`scripts/server/install-ntfy.sh`) listens on this machine and in the Tailscale network; ntfy.sh receives a message number and a hash of the channel, never the text.
- `/api/groceries` and `/api/recipes` (family members): one shopping list and recipe book shared by the whole family. Every family profile may read, add, tick, move and delete items and recipes; items record who added them. Names are capped at 80 characters, amounts at 30, recipes at 60 ingredients and 4,000 characters of method, the list at 500 items and the book at 500 recipes. Ids are 32-character hex; nothing outside the groceries store is read or written. The price routes under it (`prices`, `shops`, `products`, `product`) are for family members too: they read public prices kept from one fixed government site, never send the list or the user's text there, and save only the family's chosen shops (at most 6) and products. The shopping routes (`trip`, `asks`) say which family member is at the shop and who was asked to go; an ask names only an existing profile, and a person can only start or finish their own trip. The Shop routes (`nearby`, `shop`, `products`) show public price data. `nearby` takes a position or a town, answers with the nearest branches and keeps neither; the position never leaves the server and is not logged. A branch someone looks at is read for three days, twelve branches at most. A product's picture comes only from the picture hosts of the price tracker, Lidl and Penny, over the same checked connection as recipe pictures, and is converted to JPEG; its nutrition comes from Open Food Facts, which receives the barcode and nothing else. The bills (`bills`) hold a total in forints, a shop's name and a day; every family member may read, change and delete them. The prices of Lidl and Penny are also read from their public websites, one page every ten seconds, once a night, from fixed addresses; nothing about the family is sent. The loyalty cards (`cards`) are each person's own: only whether they have one is kept, never a number. Prices the family enters (`price`) and names of scanned products (`barcodes`) belong to the whole family; Open Food Facts receives the barcode of an unknown product and nothing else. The camera's picture is read on the device and never leaves it.
- AI (28 December 2026, `music_web/ai_service.py`): `/api/recipes/read` sends a pasted text, or the words of a recipe page without a list, to OpenAI (`gpt-6-luna`, `store: false`). Nothing else about the family goes along; the person is a keyed hash. The text is first checked by OpenAI's free moderation, and a flagged text never reaches the model. The model has no tools, files or web access and answers in a fixed form, whose every value is checked like typed input; nothing is saved until a person saves it. Limits: 1 dollar a month for the family, 40 questions a day for each person, kept in `.ai-spending.json`; when that record cannot be read, nothing is asked. The key lives in `/etc/familyhub-music-web/openai-key`, readable by the web server only, is entered with `scripts/server/set-ai-key.sh`, and is never logged. Without a key the feature is off and a pasted text stays in the form.
- `/api/food` (29 December 2026, family members): the food diary. Each request reads and changes only the signed-in profile's days; no route takes a profile, and nobody, the admin included, can open another person's diary. The saved foods are shared by the family without any mark of who added or ate them. `/api/food/find` sends the typed note to OpenAI through `music_web/ai_service.py` with its limits; the answer is checked and is saved only after the person agrees. `/api/food/recipes/<id>` works a recipe's portion out on the server and sends its title and ingredients the same way when too few of them are known. `/api/food/combine` and `/api/food/entries/<id>/split` (30 December 2026) replace entries of the signed-in profile only; an id from another diary answers 404.
- `/api/plan` (29 December 2026, family members): one week of meals shared by the whole family, kept beside the recipes. Every family profile may fill, change and empty it. It says nothing about who ate what; that stays in each person's food diary. Dates are limited to the coming 60 days, portions to 50, a meal to four dishes.
- `/api/recipes/read` (family members) downloads the web page behind a pasted link, and its picture. `music_web/public_fetch.py` resolves the name once, refuses the link when any answer is not a public address (home network, loopback, link-local, multicast and mapped addresses), connects to that very answer, allows only ports 80 and 443 and no user names, checks every redirect the same way, and stops at 5 redirects, 15 seconds, 4 MB for a page and 8 MB for a picture, also after unpacking. At most two links are read at a time. Page text is parsed, never shown as HTML, and the site learns neither the app's name nor the person's. Pictures, from a page or a phone, are always converted to JPEG by ffmpeg, stored by the hash of their content, and removed after a day when no recipe uses them.
- `/api/wordle/preview` (administrators only): scores a practice game against a later day's answer. It saves nothing and never creates the day's puzzle, so the word stays changeable. Days after today and within 60 days only; it reveals the answer only after the practice game ends.
- `/api/wordle/overrides`, `/api/wordle/overrides/picture` (administrators only): list the special days, and choose a day's word, text and picture. Pictures are converted to JPEG with a 3 MB limit. Reading one takes only the name of a file in the picture folder and answers with `no-store`. A day's word can change only until somebody has opened its puzzle.
- `/api/wordle/explanation` and its picture (family profiles that finished that day's puzzle): the picture route also checks the day and the word.
- `/api/wordle/recap` (family profiles): claims yesterday's recap once.
- `/api/watch/*` (family profiles): rooms are private to invited profiles; each call checks room membership. State is in memory only. Somebody who was in a room may join it again without a new invitation while it exists. A person who asks nothing for 8 seconds is not waited for, and leaves the room after 10 minutes (30 during a break). An invitation lasts 15 minutes. `loading` can hold the others up three times in ten minutes. `choose` only marks the member who looks for the next title, so nobody waits for them. A room carries only the title's Jellyfin id, kind and name; every device opens the film with its own profile's rights.
- `/api/quickplay`, `/api/quickplay/choices` (family profiles): read the signed-in profile's own listening history. Taste mode validates its flags, new-song percentage and library recording IDs, then uses the picked artists and recordings to limit queue genres. The existing per-profile rate limits apply. The Quick play view of `/api/listening/summary` reads older play counts from the same profile's yearly aggregates.
- `/api/server/seeding/<ident>/<action>` (server administrators): pause or resume one torrent.
- `/api/server/upgrades` and `/api/server/upgrades/<old_id>/<action>` (server administrators): list lossless upgrade proposals, and approve or skip one. Approving imports a FLAC that is already downloaded on the server, moves the song's playlists and statistics onto it, and deletes the old recording. The old song is chosen by library id (validated against the item id pattern), the FLAC path comes from the server's own scan of its download folders and never from the request, and approvals run one at a time.
- `GET /api/library/better-quality` returns the signed-in family profile's upgrade jobs, with a limit of 120 requests per minute. `POST /api/library/<source_id>/better-quality` uses the session, origin, CSRF and body-size checks. It validates the saved recording ID, allows 20 requests per minute, and persists a cap of 10 new starts per profile over 24 hours. Searches use the saved catalogue metadata and public indexers. Only the server chooses the torrent and reads its completed files under the configured download roots. Job responses expose no paths, torrent references or other profiles' activity.
- `POST /api/songs/sources/prewarm` (signed-in family profiles) uses the session, origin, CSRF and body-size checks, allows 20 requests per minute, accepts only artist and album strings of 1 to 200 characters, and searches the configured public indexers through the shared 15-minute cache. It starts no download and returns only the picked releases' slot, size, seeders and title.
- `GET /api/songs/lookup`, `GET /api/songs/artists`, `GET /api/songs/artist/<artist_id>`, and `GET /api/songs/album/<album_id>` (signed-in profiles): read the local `.song-index.sqlite3` database in read-only mode, make no outbound network requests, validate query strings, integer IDs, and result limits, and share the 120-requests-per-minute per-profile limit.
- The rejected-host log line records the host, the method and the first two path segments only, because share links carry their secret in the path.

## Complete route inventory

The authenticated `/api/app/reports` route records app failures (saving, syncing, devices, the treadmill) for the signed-in profile: POST bodies are limited to 1 KB and parsed against an allow-list, and GET returns only that profile's recent reports.

The authenticated POST to `/api/playback/diagnostics` accepts the `client_exit` stage. It logs allow-listed Android exit reasons and importance, relative timings, and up to three managed method names with the exception type. The existing request limits and CSRF checks apply.

The existing `POST /api/movies/library` route forwards the exact `UserItems/{itemId}/HideFromResume` action with the grant's Jellyfin viewer and `hide=true`. Continue watching dismissals are stored under the issuing FamilyHub profile. Next Up writes stay local and match a series and its current episode. The route inventory is unchanged.

`GET /api/activity/online` needs a FamilyHub session like the other family routes. It returns each online profile's name, its activity kind and, unless that profile paused its listening history, a song, film or episode title with artwork. Film posters are public Jellyfin image addresses built from an item id and image tag. The existing `POST /api/movies/library` route now also reads the `Sessions/Playing` reports it already forwards: after Jellyfin accepts one, the grant's profile gets its watch time and on-screen title updated from the validated item id, position and paused flag. A report that fails validation, a failed item lookup and a failed save are logged with their cause and never fail the player. Profiles with paused history record no watch time. The route inventory gains only the online route.

`GET /api/leaderboard` requires a live family session and allows 30 requests per minute per profile. It accepts known categories, periods and numeric ranking statistics. Music and Movies exclude profiles with paused listening history, including from Records. The games (Wordle, Sudoku, Topple, Shapes, Word Families) list every profile, because that setting covers listening only. Today's Wordle results remain private until every profile finishes. Before the reveal, Today includes only the viewer's own Wordle values without a rank, the first page (`all`) leaves today's Wordle out, and the shared records use earlier games. A record names what it was: the Wordle word, the films or the song of that day, the first day of a streak, and the next best person. Today's Wordle answer is left out of records for a viewer who has not finished it. Jellyfin item reads use each profile's uniquely mapped regular account and bounded requests to the configured server. The route returns aggregate values and titles, keeps credentials server-side, and serves stored watch minutes when Jellyfin is unavailable.

`POST /api/playback/control` also takes a new volume, shuffle, repeat and stop for another device of the same profile. The server checks each value, sends it only to a device that announced the action in its check-in, and never passes it to another profile. `GET /api/playback/devices/<device_id>/queue` returns the songs a device of the same profile plays from while that device is online. `GET /api/playback/wait` needs the same session. It holds the request for up to 20 seconds and answers only whether something waits for the named device of this profile; the contents come with the device's next check-in. At most twenty requests wait at once, and a device's new request ends its earlier one.

The following rules are registered with family mode enabled. Feature flags and profile mappings can make individual routes unavailable.

```text
GET /
GET /admin
GET /admin/<name>
GET /api/access-keys
GET /api/access-keys/mine
POST /api/access-keys
DELETE /api/access-keys/<identifier>
GET,POST /api/app/reports
GET /api/activity/online
GET /api/activity/stats
GET /api/admin/discovery
POST /api/admin/discovery
GET /api/app-updates/<platform>
GET /api/app-updates/<platform>/<digest>
GET /api/artwork/<source_id>
POST /api/catalogue/<section>/resolve-all
PATCH /api/catalogue/metadata/<identifier>
POST /api/catalogue/metadata/<identifier>/undo
GET /api/catalogue/reports
POST /api/catalogue/reports
POST /api/catalogue/reports/replace
POST /api/catalogue/reports/resolve
GET /api/catalogue/review
GET /api/catalogue/source-quality
POST /api/catalogue/source-quality/<identifier>/<action>
POST /api/catalogue/source-quality/replace-all
POST /api/catalogue/trimming
POST /api/catalogue/trimming/<identifier>/resolve
POST /api/client-metrics
GET /api/connect
GET /api/albums/catalogue
GET /api/albums/covers/<mbid>.jpg
GET /api/albums/search
GET /api/discovery
POST /api/discovery/<identifier>/play
POST /api/discovery/<identifier>/state
GET /api/discovery/covers/<image_id>.jpg
GET /api/artists/photos/<digest>.jpg
GET /api/online-playlists
GET /api/online-playlists/covers/<digest>.jpg
POST /api/online-playlists/open
GET /api/discovery/follow
POST /api/discovery/follow
GET /api/feedback
POST /api/feedback
GET /api/feedback/<report>
PATCH /api/feedback/<report>
GET /api/feedback/<report>/images/<int:index>
POST /api/feedback/<report>/replies
DELETE /api/files
GET /api/files/download
POST /api/files/folder
GET /api/files/links
POST /api/files/links
DELETE /api/files/links/<link_id>
GET /api/files/list
POST /api/files/rename
PUT /api/files/upload
GET /api/fitness
GET /api/fitness/shared/programs
GET /api/fitness/shared/workouts
PUT /api/fitness/shared/places/<entry_id>
GET /api/fitness/shared/<any(shapes, topple):kind>/<entry_id>
GET /api/fitness/photos
GET /api/fitness/photos/<photo_id>
PUT /api/fitness/photos/<photo_id>
DELETE /api/fitness/photos/<photo_id>
DELETE /api/fitness/<entry_id>
PUT /api/fitness/<entry_id>
GET /api/game-inbox/<game>
POST /api/game-inbox/<game>
DELETE /api/game-inbox/<game>/<id>
GET /api/jobs
POST /api/jobs
GET /api/jobs/<job_id>
POST /api/jobs/<job_id>/cancel
GET /api/jobs/<job_id>/media/<asset>
GET /api/leaderboard
GET /api/library
POST /api/library/<source_id>/better-quality
GET /api/library/<source_id>/download
GET /api/library/<source_id>/lyrics
GET /api/library/<source_id>/playback-info
GET /api/library/<source_id>/playback-source/<digest>
GET /api/library/<source_id>/playback/<digest>/audio.m4a
GET /api/library/<source_id>/playback/<digest>/audio.opus
GET /api/library/additions
POST /api/library/additions
GET /api/library/better-quality
GET /api/listening/events
POST /api/listening/events
DELETE /api/listening/history
POST /api/listening/invites
GET,POST /api/listening/pokes
DELETE /api/listening/pokes/<key>
GET,POST /api/listening/rooms
DELETE,GET,PUT /api/listening/rooms/<key>
POST /api/listening/rooms/<key>/join
GET /api/listening/summary
GET /api/listening/wrapped
POST /api/movies/audio-sources
POST /api/movies/audio-track
POST /api/movies/audio-track/<job_id>/delete-source
GET /api/movies/collections
POST /api/movies/collections/request
POST /api/movies/download
GET /api/movies/downloads
GET /api/movies/estimate
POST /api/movies/find
GET /api/movies/health
GET /api/movies/index/film
POST /api/movies/index/names
GET /api/movies/index/search
POST /api/movies/library
POST /api/movies/matches
GET /api/movies/media/<ticket>/<path:resource>
POST /api/movies/media/close
POST /api/movies/notifications
GET /api/movies/person/<ident>
GET,POST /api/movies/ratings
GET /api/movies/related
POST /api/movies/releases
POST /api/movies/report
POST /api/movies/request
POST /api/movies/request-search
GET /api/movies/source-icon/<int:indexer_id>
GET /api/movies/title-details
POST /api/movies/season-episodes
POST /api/movies/saves/check
POST /api/movies/saves/done
POST /api/movies/session
POST /api/movies/subtitle
GET,POST /api/movies/subtitle/sync
GET /api/movies/trailer
POST /api/movies/videa-download
POST /api/movies/videa-search
POST /api/movies/youtube-download
POST /api/movies/youtube-metadata
POST /api/movies/missing-seasons
POST /api/playback/activity
POST /api/playback/control
GET /api/play/<game>/<code>
GET /api/playback/devices
GET /api/playback/devices/<device_id>/queue
GET,POST /api/playback/diagnostics
GET /api/playback/find
GET /api/playback/handoff/<command_id>
POST /api/playback/play
POST /api/playback/takeover
POST /api/playback/transfer
GET /api/playback/wait
GET /api/playlists
POST /api/playlists
GET /api/playlists/<owner>/<pid>/artwork/<digest>.jpg
DELETE,PATCH /api/playlists/<pid>
POST /api/playlists/<pid>/download
POST /api/playlists/<pid>/import
GET /api/playlists/<pid>/match
POST /api/playlists/<pid>/match
DELETE,GET,POST /api/playlists/<pid>/prepare
POST /api/playlists/<pid>/recording
GET /api/playlists/link-name
GET /api/playlists/<pid>/torrents
POST /api/playlists/spotify
POST /api/playlists/youtube
GET /api/profile-images/<owner_key>/<digest>.jpg
POST /api/profile/image
POST /api/profile/password-setup
PATCH /api/profile/name
GET,PATCH,PUT /api/profile/playback
GET,PATCH /api/profile/preferences
POST /api/profile/select
POST /api/profiles
POST /api/queue
GET /api/home/radio
POST /api/home/album
POST /api/home/album/play
POST /api/home/album/complete
POST /api/home/album/get
POST /api/home/album/save
POST /api/radio
POST /api/artist-songs
POST /api/recommendations
POST /api/recommendations/match
POST /api/search
GET /api/server/perf
GET /api/server/movie-index
POST /api/server/movie-index/run
POST /api/server/restart-notice
GET /api/server/seeding
GET /api/server/upgrades
GET /api/server/stats
GET /api/server/stats/now
GET /api/share/<secret>
GET,POST /api/share/<secret>/download
GET /api/songs/album/<album_id>
GET /api/songs/artist/<artist_id>
GET /api/songs/artists
GET /api/songs/lookup
POST /api/songs/sources/prewarm
POST /api/trakt/disconnect
POST /api/trakt/link
POST /api/trakt/link/poll
POST /api/trakt/send
GET /api/trakt/status
POST /api/transition
POST /api/uploads
PUT /api/wordle/activity
GET /api/wordle/family
POST /api/wordle/guess
GET /api/wordle/random
GET,PUT /api/wordle/settings
GET /api/wordle/stats
GET /api/wordle/today
GET,POST /login
POST /logout
GET /static/<path:filename>
DELETE /api/watch/invites/<invite_id>
GET /api/quickplay/choices
GET /api/watch/invites
GET /api/wordle/explanation
GET /api/wordle/explanation/picture/<word>.jpg
GET /api/wordle/explanation/word
GET /api/wordle/overrides
GET /api/wordle/overrides/picture
GET,POST /api/watch/rooms
GET,PUT /api/watch/<key>/state
POST /api/quickplay
POST /api/server/seeding/<ident>/<action>
POST /api/server/upgrades/<old_id>/<action>
POST /api/watch/<key>/break
POST /api/watch/<key>/chat
POST /api/watch/<key>/choose
POST /api/watch/<key>/end
POST /api/watch/<key>/invite
POST /api/watch/<key>/join
POST /api/watch/<key>/leave
POST /api/watch/<key>/loaded
POST /api/watch/<key>/loading
PUT /api/watch/<key>/media
POST /api/wordle/practice-review
GET /api/wordle/practice-stats
GET /api/wordle/collection
GET /api/groceries
POST /api/groceries/items
PATCH /api/groceries/items/<raw_id>
DELETE /api/groceries/items/<raw_id>
POST /api/groceries/clear
GET /api/groceries/prices
POST /api/groceries/nearby
GET /api/groceries/shop/<shop_id>
GET /api/groceries/shop/<shop_id>/aisles/<aisle>
GET /api/groceries/shop/<shop_id>/search
GET /api/groceries/products/<id>
PUT /api/groceries/products/<id>
PUT /api/groceries/products/<id>/price
DELETE /api/groceries/products/<id>/price
PUT /api/groceries/products/<id>/liked
PUT /api/groceries/products/<id>/sold
GET /api/groceries/cards
PUT /api/groceries/cards
GET /api/groceries/barcodes/<raw>
PUT /api/groceries/barcodes/<raw>
GET /api/groceries/products/<id>/nutrition
GET /api/groceries/products/<id>/picture
GET /api/groceries/shops
PUT /api/groceries/shops
GET /api/groceries/items/<raw_id>/products
PUT /api/groceries/items/<raw_id>/product
POST /api/groceries/trip
POST /api/groceries/trip/finish
GET /api/groceries/asks
PUT /api/groceries/asks/<user>
DELETE /api/groceries/asks/<user>
GET /api/groceries/bills
POST /api/groceries/bills
PUT /api/groceries/bills/<raw_id>
DELETE /api/groceries/bills/<raw_id>
GET /api/phone-notices
POST /api/phone-notices/test
GET /api/food/day
GET /api/food/month
GET /api/food/foods
POST /api/food/foods
PUT /api/food/foods/<raw_id>
DELETE /api/food/foods/<raw_id>
POST /api/food/find
POST /api/food/combine
POST /api/food/recipes/<raw_id>
POST /api/food/entries
PUT /api/food/entries/<raw_id>
DELETE /api/food/entries/<raw_id>
POST /api/food/entries/<raw_id>/split
GET /api/recipes
POST /api/recipes
PUT /api/recipes/<raw_id>
DELETE /api/recipes/<raw_id>
POST /api/recipes/<raw_id>/add
GET /api/recipes/<raw_id>/guide
POST /api/recipes/<raw_id>/guide
GET /api/recipes/<raw_id>/prices
GET /api/recipes/prices
PUT /api/recipes/home
POST /api/recipes/read
DELETE,GET /api/sudoku/together/<key>
GET /api/sudoku/together
GET /api/sudoku/together/invites
POST /api/sudoku/together
POST /api/sudoku/together/<key>/join
POST /api/sudoku/together/<key>/moves
POST /api/recipes/pictures
GET /api/recipes/pictures/<digest>
GET /api/recipes/week
POST /api/recipes/week
PUT /api/recipes/week/<raw_id>
DELETE /api/recipes/week/<raw_id>
GET /api/recipes/week/prices
POST /api/recipes/week/add
GET /api/plan
POST /api/plan/fill
GET /api/plan/ideas
POST /api/plan/meals
PUT /api/plan/meals/<raw_id>
DELETE /api/plan/meals/<raw_id>
GET /api/plan/needs
POST /api/plan/list
GET /api/wordle/history
POST /api/wordle/preview
POST /api/wordle/recap
PUT /api/wordle/overrides
PUT /api/wordle/overrides/picture
```

## Fitness profile data and shared treadmill patterns

Fitness entries are private to the signed-in profile, including the new kinds `profile` (birth date, sex, height), `setup`, `goal` and `plan`. The birth date is personal data and is returned only to its owner. Three reads cross profiles; both require a family sign-in and send `Cache-Control: no-store`. `GET /api/fitness/shared/programs` returns only entries of kind `program` (name and speed, incline and time blocks) with the author's profile name. `GET /api/fitness/shared/<kind>/<entry_id>`, for the kinds `shapes` and `topple`, returns only entries of that kind with that one id (the board, time, moves and, for Shapes, the order of the shapes) with the author's profile id, and is empty until the caller has solved the same board. Nobody can change or delete another profile's pattern; using one saves a copy under the caller's own profile. `GET /api/fitness/shared/workouts` returns the family's workout places and, from each other member's latest plan, only the day types and exercise identifiers with the author's profile id.

`PUT /api/fitness/shared/places/<entry_id>` lets any family member create or edit a shared workout place (its name and equipment, at most 8 KB). It needs a family sign-in and the usual CSRF and origin checks, and refuses an edit based on an older revision with 409.

The game inbox (`/api/game-inbox/<game>`) needs a family sign-in. Members read and delete only their own waiting puzzles. Sending goes to every other family profile, accepts only the puzzle code format of that game, and is limited to 30 sends a minute and 500 waiting puzzles per profile.

Personal-record photos (`/api/fitness/photos`) are private to the signed-in profile: every query is keyed by the caller's profile, ids must be 32 hexadecimal characters, uploads must be JPEG and at most 900 KB, each profile keeps a bounded number, and photo responses are `private` with `Vary: Cookie` (the list is `no-store`). Changes go through the same CSRF and origin checks as every other write.

Sudoku together (`/api/sudoku/together`, 29 December 2026, `music_web/sudoku_together.py`) needs a family sign-in. Only the people a board was made for can open it, write in it or leave it; anyone else gets the same answer as for a board that does not exist. Guests must be other family profiles, three at most. The puzzle is checked as a real, finished Sudoku, given squares cannot be changed, and every move is checked for its square, digit, notes and writer. Starting is limited to 20 boards a minute and 20 open boards a person, and an untouched board goes after 14 days. Changes go through the same CSRF and origin checks as every other write.
