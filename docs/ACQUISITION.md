# Acquisition

> **17 November 2026:** Lidarr has been removed. qBittorrent and Prowlarr remain as candidates for the planned movie downloads; FamilyHub Music does not use them. Passages about Lidarr and Navidrome describe the earlier setup.

This optional Compose project runs Prowlarr for torrent search, qBittorrent-nox for downloads and Lidarr for music release management. They communicate over Compose's private network. Downloads stay under `/srv/familyhub/data/downloads`, mapped as `/data/downloads`. Lidarr imports to the music library's `Managed` directory through one `/data` mount; see [Music import](history/MUSIC_IMPORT.md) for its permissions, connections and pending real-album acceptance check. No torrent peer ports are published.

The only host ports are loopback WebUIs: qBittorrent on TCP 8080, Prowlarr on TCP 9696 and Lidarr on TCP 8686. For remote administration, use SSH tunnels such as `ssh -L 8080:127.0.0.1:8080 -L 9696:127.0.0.1:9696 -L 8686:127.0.0.1:8686 guest-host`, then open the corresponding `http://127.0.0.1` URLs locally.

Each service stores configuration in its own directory under `/srv/familyhub/appdata` (`qbittorrent`, `prowlarr` and `lidarr`). The appdata parent stays `root:root 0700`; each child is owned by writer UID/GID 2000 and mode 0700. The bootstrap validates all three children before changing any and never changes their contents recursively. qBittorrent keeps its existing `/data/downloads` mount. Prowlarr has only its `/config` mount. All three services use pinned images, `unless-stopped`, `no-new-privileges`, bounded JSON logs, and resource limits.

## Start

After storage bootstrap has created the standard paths and writer account, copy `.env.example` to `.env` if needed, then run as the guest administrator:

```sh
sudo ./scripts/bootstrap-acquisition.sh
sudo runuser -u familyhub-writer -- mkdir -p /srv/familyhub/data/media/music/Managed
docker compose -f compose.acquisition.yaml --env-file .env up -d
```

The bootstrap requires root and validates the appdata path and all three service directories before making changes. It creates or adjusts only those three directories. It does not create the downloads directory; storage bootstrap owns that path. The command above creates the separate music root as the writer role; adjust that path if `FAMILYHUB_DATA` differs from the default.

## First use

Open `http://127.0.0.1:9696` from the guest, or through an SSH tunnel. Complete Prowlarr's first-use setup and keep its native authentication enabled. Choose a unique administrator credential; do not put it in environment files or logs. No indexers are preconfigured. The owner will review and configure public-source catalogues in Prowlarr after this foundation is reviewed.

Open qBittorrent at `http://127.0.0.1:8080`. Its upstream image prints the temporary first-use WebUI password to its container log. Read it locally with `docker compose -f compose.acquisition.yaml --env-file .env logs qbittorrent`, sign in as `admin`, and immediately set a unique password in **Tools > Options > WebUI > Authentication**. Do not copy the temporary password into environment files or publish logs. qBittorrent keeps its native authentication enabled.

In qBittorrent settings, set the default save path to `/data/downloads/complete` and the incomplete path to `/data/downloads/incomplete` before adding torrents. Configure **Settings > Download Clients** in Prowlarr using host `qbittorrent` and internal port `8080`. Verify downloaded files appear under the host downloads directory. This setup does not involve purchases or existing tracker accounts.

**Owner decision, 22 November 2026:** movie and TV acquisition will use public torrent sources, and the owner accepts the legal and ISP risk of downloading content the household may not hold rights to. The sourcing method is scheduled after the Movies interface work. Before any movie or TV download starts, qBittorrent's traffic must go through a paid, P2P-permitting VPN (for example Gluetun with `network_mode: service:gluetun`), with the kill switch confirmed by a test in which the VPN is stopped and qBittorrent has no connectivity. The music intake tool is unaffected.

### Connect the download VPN

Use a WireGuard profile from a P2P-permitting endpoint. On the Debian server, store the profile as `/srv/familyhub/appdata/gluetun/wg0.conf` with root ownership and mode `0600`. Gluetun's custom provider requires an endpoint IP address. Keep the profile and its private key outside Git and environment files. Adjust the path if `FAMILYHUB_APPDATA` differs from the default. [Gluetun custom WireGuard setup](https://github.com/qdm12/gluetun-wiki/blob/main/setup/providers/custom.md#wireguard)

With existing transfers paused, apply `compose.acquisition.vpn.yaml` alongside `compose.acquisition.yaml`. Start `gluetun` and `qbittorrent` explicitly. The override gives qBittorrent Gluetun's network namespace and keeps its WebUI on guest loopback port 8080. Prowlarr can still reach qBittorrent at `qbittorrent:8080`. In qBittorrent's advanced settings, bind the network interface to Gluetun's VPN interface before resuming any transfers.

Verify a harmless HTTPS request succeeds inside the qBittorrent network namespace while the VPN is healthy and fails while the tunnel is down. Verify that restoring the tunnel restores connectivity, and run Prowlarr's existing qBittorrent connection test. Keep both Compose files in later acquisition start commands so Compose keeps qBittorrent on the VPN network.

## Enable movie and TV requests

1. Configure the P2P VPN and verify the kill switch described above before connecting a movie or TV downloader. Keep the download client's administration local to the server or private container network.
2. Run [Radarr](https://docs.linuxserver.io/images/docker-radarr/), [Sonarr](https://docs.linuxserver.io/images/docker-sonarr/) and [Seerr](https://docs.seerr.dev/getting-started/) as private services. For both importers, mount the host data directory as `/data` and run imports as the existing writer UID/GID. Use `/data/media/movies` as the Radarr root and `/data/media/tv` as the Sonarr root. qBittorrent and the importers must see completed downloads at the same `/data/downloads` path. Jellyfin already mounts these libraries read-only under `/data/movies` and `/data/tv`.
3. Link Prowlarr to Radarr and Sonarr with indexers for the media you are authorized to download. In each importer, configure the qBittorrent connection, distinct categories such as `movies` and `tv`, completed download handling and the quality profile you want. Confirm Jellyfin's library scans detect new imports.
4. Connect Seerr to Jellyfin and add the default Radarr and Sonarr servers, roots and quality profiles in Seerr. Enable automatic search in both Seerr service settings. Import the household's Jellyfin users into Seerr and grant request permissions to the users allowed to use this feature. Grant auto-approval to users whose requests should start searching immediately. Set movie and series request limits in Seerr if needed.
5. After the VPN check, add this block to FamilyHub's private JSON server configuration and restart it. Use a Seerr release supporting `X-API-User`. Each number is a regular Seerr user ID linked to a FamilyHub profile with Movies access. Keep the key in the server configuration. Update the FamilyHub client and reopen Movies & TV.

   ```json
   "MOVIE_REQUESTS": {
     "enabled": true,
     "url": "http://127.0.0.1:5055",
     "api_key": "<Seerr API key>",
     "profiles": {"family-profile-id": 2}
   }
   ```

   Omit the block or set `enabled` to `false` to disable new requests in FamilyHub. Existing Seerr requests and downloads follow Seerr and the importers' settings.

   For exact TV season lengths when Seerr omits episode runtimes, add a TMDb API Read Access Token as `tmdb_read_token` inside the private `MOVIE_REQUESTS` block. When episode runtimes are unavailable, FamilyHub labels totals calculated from Seerr's typical episode length and episode count as estimates. Movie runtimes and Hungarian titles come from Seerr. [TMDb season details](https://developer.themoviedb.org/reference/tv-season-details)

6. Before giving the family access, use one authorized movie and one authorized series to verify search, approval, transfer, import and playback. Confirm the movie and series appear in the expected Jellyfin libraries and a repeat request does not create a duplicate. Check actual audio and subtitle tracks against the household's preferred languages.

## Scope and limits

Prowlarr manages and searches indexers. The indexers determine catalogue coverage and availability. The Compose project provides the existing download services. The optional FamilyHub request feature connects to operator-configured Seerr, Radarr and Sonarr services. [Automatic subtitles and sound](#automatic-subtitles-and-sound) describes how titles get English and Hungarian. Inbound peer connectivity requires a separate network change.

### Release search

To include torrent releases in Movies & TV searches without an exact library match, add `MOVIE_RELEASE_SEARCH` to FamilyHub's private server configuration. Set `api_key` to the Prowlarr API key, `indexer_ids` to the configured indexer IDs (up to eight), and `profiles` to the FamilyHub profile IDs allowed to search. Each profile also needs a Movies connection. `url` defaults to `http://127.0.0.1:9696`.

A source that belongs to one person's account, such as a private tracker, needs a rule in `restricted_indexers` before its ID goes into `indexer_ids`: `"restricted_indexers": {"12": {"profiles": ["owner-id"], "daily_limit": 2, "minimum_age_days": 7}}`. Only the listed profiles search it and download from it, `daily_limit` counts the last 24 hours, and newer releases stay out of the results. An incomplete rule closes the source for everybody. Downloads started outside FamilyHub are not counted. The seeding recorder starts queued nCore torrents at once, because nCore counts only running torrents as seeding.

Prowlarr fetches every torrent file twice by default: once to test the link and once to pass the file on. A source that counts fetched files then counts one download as two. Copy the source's definition from `/config/Definitions/<name>.yml` to `/config/Definitions/Custom/<name>-once.yml`, give the copy its own `id` and `name`, and add the top-level lines `testLinkTorrent: false` and `testlinktorrent: false`. Then set the indexer's `definitionFile` to `<name>-once` through Prowlarr's API, which keeps the stored login. Prowlarr reads the first spelling and ignores the second one, although its own definitions use it (checked with its public source, 23 Dec 2026). A changed copy is read again after a restart or the daily definition update.

A query ending in `S2` or `Season 2` first searches with `S02`. An indexer that returns no matching pack gets a title-only lookup. FamilyHub keeps packs matching the requested title and season in both cases.

Best match puts shared 1080p and higher releases first, followed by shared lower resolutions and releases with no active shares. Each tile estimates download time at 100 Mbps. The actual speed depends on the server's connection and the people sharing the file.

### Per-release downloads and subtitles

- [ ] Follow the [download VPN check](#connect-the-download-vpn), then create a qBittorrent category named `familyhub`. Set its save path under the downloads directory and configure the agreed 2.0 share ratio in qBittorrent.
- [ ] In Prowlarr under **Settings → Download Clients**, add or select the qBittorrent client used for direct Prowlarr searches. Set its category to `familyhub`, test the connection, and select that client for the applicable torrent indexers. [Prowlarr download client settings](https://wiki.servarr.com/prowlarr/settings#download-clients)
- [ ] Configure release search above and add this block to FamilyHub's private JSON configuration. Use the private qBittorrent Web API URL. Give the profiles that start downloads a linked Jellyfin account and an entry in `MOVIE_DOWNLOADS.profiles`; they also see the download queue. Adding audio tracks and the seeding page also require `ADMIN_USERS`. Release tiles also require release-search access.

  ```json
  "MOVIE_DOWNLOADS": {
    "profiles": ["family-profile-id"],
    "qbittorrent": {
      "url": "http://127.0.0.1:8080",
      "user": "<qBittorrent WebUI user>",
      "password": "<qBittorrent WebUI password>"
    }
  }
  ```

- [ ] In Jellyfin, install **Open Subtitles** from the plugin catalog and connect an OpenSubtitles.com account. Enable subtitle management for the linked regular Jellyfin users who should search and download subtitles. Use Jellyfin's writable metadata storage for downloaded subtitles when the movie and TV mounts are read-only. [Jellyfin Open Subtitles](https://jellyfin.org/docs/general/server/plugins/open-subtitles/) · [Jellyfin subtitle downloads and user permissions](https://jellyfin.org/posts/roku-300/)
- [ ] Restart FamilyHub after saving its configuration. From an authorized profile, grab one release you have permission to download and confirm it appears in `familyhub` and **On the server**. During playback, find and add a subtitle with a regular Jellyfin account and verify the text appears while the video continues.

For YouTube audio, local files and trimming, use the administrator [music intake tool](MUSIC_INTAKE.md). Its tagged imports go into `Local Imports`, alongside Lidarr's `Managed` directory, and Navidrome scans both.

Movies uses the same download profiles for YouTube and Videa videos. Matches
from Videa and full-film matches from YouTube join the release results. Both
sites share one queue and save one video at a time under
`/srv/familyhub/data/downloads/youtube/<title>/`. Set
`MOVIE_DOWNLOADS.youtube_dir` to use a different writable directory. The Movies
service needs yt-dlp and FFmpeg on its PATH. Queue history lasts until the
service restarts.

If Videa's title search misses an episode or season, FamilyHub checks the
configured episode page and its related videos, or tries another numbering
format when there is no configured page. Add known Videa episode pages under
`MOVIE_DOWNLOADS.videa_seeds`. A search such as `Most Wanted A hajsza S2`
shows one card with the number of matched episodes. Download queues the
episodes together, and **On the server** shows the season's combined progress.

```json
"videa_seeds": {
  "Most Wanted A hajsza": "https://videa.hu/videok/film-animacio/most-wanted-a-hajsza-s02e01-film-animation-lTPdnqR9dF0gU7I9"
}
```

## Automatic Jellyfin import

FamilyHub checks qBittorrent's `familyhub` category on startup and every two
minutes. It takes the main video from a film release and the numbered videos
from a season release. A film goes into `movies/Title (Year)/Title (Year).mkv`
when the release supplies a year. An episode goes into
`tv/Series/Season 01/Series - S01E01.mkv`. The importer reuses an existing
series folder even when its name includes a year. Check the folder names if
more than one series matches. The importer preserves the video
extension and embedded tracks. English and Hungarian subtitles and sound
that came with the release as files of their own go beside the video. Extras
stay in the download directory. Season videos need a season and episode
number in their filenames.

A video in RAR volumes is unpacked to `downloads/unpacked/<torrent hash>`,
imported from there and removed again. This needs `7z` on the server (Debian
package `7zip`), which opens volumes that hold the video without compression,
as release groups make them. An archive that cannot be unpacked is tried again
after six hours.

Existing videos in the same film folder or episode slot stay in place.
FamilyHub hardlinks files with the expected owner and mode when the storage
allows it. Otherwise it stages a copy, checks available space and publishes
the full copy atomically. Original torrent files stay available for seeding.
`STATE_DIR/.movie-imports.sqlite3` records completed hand-offs and pending
Jellyfin refreshes. Keep it in state backups. An interrupted copy can leave a
hidden `.familyhub-import-*.part` in the target folder. Check that the worker
has stopped before removing an interrupted staging file.

### Server rollout

1. Deploy the updated `music_web` package to
   `/usr/local/lib/familyhub/mobile/music_web` through the existing web
   release process. Ship the updated native client through the normal client
   release process to expose the Seeding section in **Server work**.
2. Keep `familyhub-music-web.service` running as `familyhub-writer` (UID and
   GID 2000). Confirm its `ReadWritePaths` includes `STATE_DIR`, the Movies
   root and the TV root. The defaults are `/srv/familyhub/data/media/movies`
   and `/srv/familyhub/data/media/tv`, mounted read-only in Jellyfin at
   `/data/movies` and `/data/tv`. Confirm those paths are included in the
   intended Jellyfin libraries. Use the existing reader ACL for UID/GID
   2001 on media and completed downloads. Hardlinks keep the source ACL.
3. In `/etc/familyhub-music-web/config.json`, retain
   `MOVIE_DOWNLOADS.qbittorrent` and `STATE_DIR`. Enable real-time monitoring
   for both Jellyfin libraries or set `JELLYFIN_API_KEY` for scan requests.
   `JELLYFIN_INTERNAL_URL` defaults to `http://127.0.0.1:8096`.
   Merge the following into `MOVIE_DOWNLOADS`.

   ```json
   "import": {
     "enabled": true,
     "dry_run": true
   }
   ```

   Override `downloads_dir`, `movies_dir` or `shows_dir` in that block if
   the host paths differ. The default download root is
   `/srv/familyhub/data/downloads`, mapped from the qBittorrent path
   `/data/downloads`.
4. Run `sudo systemctl daemon-reload` after unit changes and
   `sudo systemctl restart familyhub-music-web.service`. Read the planned
   paths with `sudo journalctl -u familyhub-music-web.service -n 100`. Dry-run
   validates sources and paths and writes no media or import records. Set
   `dry_run` to `false`, then restart the service to enable imports.
   Jellyfin detects new files via real-time monitoring or a scan request when
   a key is configured. Set `enabled` to `false` and restart to pause import.
5. Verify one authorized movie or season. Check the destination and
   `2000:2000` ownership with mode `0660`, confirm Jellyfin can play it, and
   check that qBittorrent still sees the original files. Restart the web
   service and check that the library still has a single copy. Compare
   **Server work > Seeding** with qBittorrent and the recorder.

### Automatic subtitles and sound

FamilyHub gives films and episodes English and Hungarian subtitles and sound
in the background. The app has no switches for it. The work needs
`JELLYFIN_API_KEY`, FFmpeg and FFprobe, starts five minutes after the service,
and keeps its history in `STATE_DIR/.movie-languages.sqlite3`. It starts
no work on a film while somebody is watching.

**Subtitles.** Text subtitles inside a video are written out beside it, so a
player does not wait for them. The rest comes from OpenSubtitles.com with
`OPENSUBTITLES_API_KEY`, `OPENSUBTITLES_USERNAME` and
`OPENSUBTITLES_PASSWORD`. New films come first, then the next two episodes of
shows somebody watches, the other films and the other episodes. A third of
each day's downloads stays free for people who ask in the app. A title without
a result is tried again after 2, 4, 8 and 16 days, then every 30.

A downloaded subtitle gets the times of the film. Most films hold subtitles in
some language, as text or as pictures, and the index of an MKV file lists when
each one shows, so this takes under a minute even in a 74 GB film. Without
them FamilyHub listens to the voices, which takes as long as reading the whole
file. Parts of a subtitle move on their own where the other release has a
different cut, and a subtitle made for another speed is stretched. When one
surely does not fit, the next two are tried. If none of the three fits, the
first one keeps its times and the player shows "Timing not checked".
Subtitles that came with the download keep their times. The matching needs
numpy, which `requirements-mobile.txt` installs with librosa.

Releases up to 3.7.1 used a program named alass, which left many lines out of
place, some by minutes. FamilyHub checks every subtitle it timed that way,
and also one whose turn a restart ended. When lines are out of place, it looks
for another one that surely fits. Without one, it moves the old lines back as
well as it can.

Jellyfin can download exact matches as well. Set both libraries to English and
Hungarian subtitles and turn off the setting that skips downloads when the
audio matches the subtitle language. Keep those files in Jellyfin's metadata
directory while the media mounts are read-only. FamilyHub counts them as
present.

**Sound.** The missing language comes from another copy of the same film or
season on a private tracker. FamilyHub compares the two copies at 16 places
and adds the sound as `<video>.hu.mka` or `<video>.en.mka` only when they
surely match. The video itself stays as it is. Create the qBittorrent category
`familyhub-dubs` with a save path under `/data/downloads`, then merge this into
`MOVIE_DOWNLOADS`:

```json
"dubs": {
  "indexer_id": 12,
  "profiles": ["owner-id"],
  "older_from": "2027-01-01"
}
```

- `indexer_id` is a Prowlarr indexer with a rule in `restricted_indexers`. One
  of its daily downloads stays free for people, and its age rule applies.
- `profiles` lists the FamilyHub profiles whose films start downloads. Films
  that others asked for wait. For series, the season one of these profiles
  watches gets sound, in one piece when the tracker has it.
- From `older_from` on, films follow that were in the library before 3.7.1 or
  came without a request in the app, one a day. Without the date they stay as
  they are.

A film that somebody asked for goes first: the search waits up to two days for
it. The largest copies are 12 GB for a film, 30 GB for a season and 4 GB for an
episode. Camera recordings, disc images and other cuts are left out. After
three copies that do not match, a title is left alone. qBittorrent stops a copy
at ratio 2 or after 14 days, and FamilyHub deletes it once the tracker's seeding
rule is met as well (ratio 1, or 48 hours and 0.4 hours for each GB).

### Torrent ratio recorder

The timer records every torrent's last observation and the first observation
at or above the 2.0 share ratio after completion. The database at
`STATE_DIR/.torrent-ratio.sqlite3` retains records for removed torrents.
**Server work > Seeding** lists current torrents across categories and shows
the first recorded goal time where one exists. It marks samples older than
two minutes. The recorder samples every 30 seconds.

Install or update the recorder with these commands from the release checkout.
Keep the existing database. Adjust the unit's `ReadWritePaths` if
`STATE_DIR` differs from `/var/lib/familyhub-music/state`.

```sh
sudo install -m 0644 scripts/torrent-ratio-audit.py /usr/local/lib/familyhub/torrent-ratio-audit.py
sudo install -m 0644 scripts/systemd/familyhub-torrent-ratio.service scripts/systemd/familyhub-torrent-ratio.timer /etc/systemd/system/
sudo systemctl daemon-reload
sudo systemctl enable --now familyhub-torrent-ratio.timer
sudo systemctl start familyhub-torrent-ratio.service
```

Read proof for a title or hash with
`sudo -u familyhub-writer /usr/bin/python3 /usr/local/lib/familyhub/torrent-ratio-audit.py --show "Title"`.
Use `--show` alone for all records.

## Upstream references

- [LinuxServer Prowlarr container documentation](https://docs.linuxserver.io/images/docker-prowlarr/)
- [qBittorrent-nox container documentation](https://github.com/qbittorrent/docker-qbittorrent-nox)
- [qBittorrent image package and published digests](https://github.com/qbittorrent/docker-qbittorrent-nox/pkgs/container/docker-qbittorrent-nox)

## Development verification

Both pinned services were deployed in the Debian VM on 8 November 2026. Application processes run as writer UID 2000; their container init helpers retain root. Bootstrap syntax, Compose rendering, repeated bootstrap runs, symlink rejection before sibling changes, and rejection of non-root invocation passed. Unauthenticated API requests returned HTTP 403 for qBittorrent and HTTP 401 for Prowlarr. Prowlarr forms authentication is required and its analytics setting is disabled. No public admin endpoint was configured.

The temporary qBittorrent password was replaced. New Windows copies of the two acquisition passwords use DPAPI encryption in the ignored, restricted `.local/playback/` directory. Native app configuration and database secrets still need appdata protection and encrypted backups; DPAPI does not encrypt the applications' Linux data. Existing playback test credential JSON remains a separate development limitation.

Prowlarr's native qBittorrent connection test passed. The private VM holds the public indexer configuration. A 792,723,456-byte Debian installer torrent completed from real peers and its SHA-512 matched the HTTPS mirror checksum. File ownership was 2000:2000, mode 0660, under the completed-download path. Credentials and save-path configuration survived a qBittorrent restart. Jellyfin and Navidrome health checks remained HTTP 200.

The workstation qBittorrent SSH tunnel uses `127.0.0.1:8080`, matching the guest port. A different forwarded port triggered its Host-header check. Keep native authentication and Host-header checks enabled. Current SSH tunnels are development processes and do not automatically recover after a workstation reboot. Tailscale private app access does not change the torrent client's outbound route or hide it from torrent peers.

On 10 November 2026, Lidarr was added and its native connections and hardlink permissions passed. The music intake tool passed generated-track import and Navidrome original-byte playback, plus a Creative Commons YouTube audio download. See [Music verification](history/MUSIC_VERIFICATION.md) for evidence and limits.

Next acceptance check: a real MusicBrainz-matched album through Lidarr, including identity, track list, unchanged source bytes and player scan. Automatic lossy fallback remains an owner decision; the intake tool accepts a specifically selected YouTube URL and records its lossy origin. Larger bit depth or sample rate alone does not establish better source quality. Movie matching must check the actual Hungarian/English streams and Hungarian subtitle track; the presence of the film title in search is insufficient.
