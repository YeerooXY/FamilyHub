# First review pass, 3 Dec 2026 (downloading, plus the start of music)

Read by hand, not by agents. Items marked verified were confirmed by reading the code or by measuring the server.

## Found and fixed on the server
- **Byparr leaked Firefox processes (verified, measured).** Byparr, the Cloudflare helper behind some indexers, held 33 Firefox processes inside its 1.5 GB memory cap and read about 400 MB every 10 s per process from the disk. The server's I/O pressure was 42% and its load average 22. Restarting the container dropped pressure to under 1%. It will come back until the cause is handled.
  - Likely cause: each release search, and each prefetch when a title page opens, fans out across the Cloudflare-protected indexers and starts a browser per request.
  - Proposed fix: a cap on Byparr's concurrent browsers (or a larger memory cap), a nightly restart, and no prefetch to Cloudflare-protected indexers. Then persist `--blkio-weight 20` in `compose.vpn.yaml` (it is not persisted yet).

## Downloading
1. **SPEED, `movie_torrents.py` `/api/movies/downloads`:** `queue_lock` is held while `read_downloads` talks to qBittorrent (2 s login plus 2 s read). Every other request for the queue waits for the lock for up to 4 s when qBittorrent is slow. Fix: refresh outside the lock and let waiting requests use the last snapshot.
2. **SPEED, `movie_torrents.py` `torrent_session`:** logs in to qBittorrent on every request (queue refresh, seeding view, pause and resume). The shared `torrent_clients.Qbittorrent` keeps its session. Fix: reuse it.
3. **DUPLICATION, `movie_torrents.py` `server_seeding_control`:** repeats the stop/pause and start/resume fallback that `torrent_clients.Qbittorrent.set_paused` already has. Fix: call `set_paused`.
4. **BUG (small), `torrent_clients.Qbittorrent.call`:** `read(limit)` truncates silently, so `torrents()` on a list over 4 MB raises a JSON error. Fix: read `limit + 1` and raise a clear error, as `rows()` does.
5. **BUG (small), `movie_download`:** the download options are recorded before the grab. If the grab fails with no status (network error) or a 5xx, `forget_options` is never called and a stale option entry stays. Fix: forget on every failure path.
6. **SPEED (suspicion), `torrent_clients.Prowlarr`:** the `private`/`checked` cache is shared between threads without a lock, and `_get` waits up to 90 s.
7. **PLANNED WORK, private trackers for music:** `lossless_finder.rank` rejects any release marked `private`, and `lossless_finder.Prowlarr.search` keeps only public indexers. Both need to change together, with the seeding limits (ratio 2.0 or 30 days) for private releases only.
8. **STRUCTURE:** `movie_torrents.py` (294 lines) mixes the queue, seeding, YouTube, Videa and grabbing. Split into `movie_queue.py`, `movie_seeding_routes.py`, `movie_videa_routes.py` and keep `movie_download` with the grab.

## Music (started)
9. **SPEED (verified by reading), `music_web/__init__.py` `scratch_size` and `scratch_scanner`:** every 30 s (`SCRATCH_SCAN_SECONDS`, not overridden in the server config) a background thread walks the whole intake workspace and opens up to 16,500 manifests. The code comment says this takes 20 s or more on the busy hard disk. Not measured yet. Fix: scan every 10 minutes, or keep the total from the library index.
10. **SPEED (suspicion), `validate_source`:** with `candidates is None` it lists the whole intake directory for every verification.
