# Song name index

Local SQLite catalogue of the top 3 to 5 million most listened-to songs (default `4,000,000`), stored at `<STATE_DIR>/.song-index.sqlite3` (falling back to `<WORKSPACE>/.song-index.sqlite3`). Each song appears once after canonical collapse, alongside normalized `artists`, `albums`, and `album_tracks` tables so search, Quick play, and catalogue browsing resolve locally without calling YouTube first.

## Datasets, sizes, and licences

| Source | Endpoint | Format and size | Update cadence | Licence | Use in builder |
|---|---|---|---|---|---|
| MusicBrainz core dump | `https://data.metabrainz.org/pub/musicbrainz/data/fullexport/` (`LATEST` -> `YYYYMMDD-HHMMSS/mbdump.tar.bz2`, `SHA256SUMS`) | PostgreSQL `COPY` TSV inside `.tar.bz2`, ~7.8 GB compressed | Twice weekly | CC0 1.0 Universal (public domain) | Streams `artist`, `artist_credit`, `artist_credit_name`, `artist_type`, `iso_3166_1`, `language`, `genre`, `recording`, `recording_alias`, `isrc`, `release_group`, `release_group_primary_type`, `release_group_secondary_type`, `release_group_secondary_type_join`, `release`, `release_status`, `release_country`, `release_unknown_country`, `medium`, `track`, `l_recording_work`, and `work_language` directly from the archive without full extraction. |
| MusicBrainz derived tags dump (optional) | Same snapshot folder (`YYYYMMDD-HHMMSS/mbdump-derived.tar.bz2`, `SHA256SUMS`) | PostgreSQL `COPY` TSV inside `.tar.bz2`; exact byte size read from the `Content-Length` HTTP header at build time | Twice weekly | CC BY-NC-SA 3.0 US (for the family's private, non-commercial use only; never redistribute the built index; pass `--no-genres` to build a CC0-only index) | Streams `tag`, `recording_tag`, `release_group_tag`, and `artist_tag` and keeps tags matching MusicBrainz genres. |
| ListenBrainz incremental daily dumps | `https://data.metabrainz.org/pub/musicbrainz/listenbrainz/incremental/` (`listenbrainz-dump-<n>-<yyyymmdd>-<hhmmss>-incremental/listenbrainz-listens-dump-*-incremental.tar.zst`, `.sha256`) | Daily `.tar.zst` archives containing JSON Lines listen records; real daily files are ~440 to 710 MB (folders under 1 MB are empty ~2.8 KB placeholders and are skipped), totalling ~35 to 40 GB streamed over 60 days (`--days 60`) | Daily | CC0 1.0 Universal (family non-commercial use is free) | Streams `zstd -dc` directly into Python's tar reader one day at a time without storing decompressed data, spills capped per-user counts to staging SQLite, and deletes each daily archive immediately after commit. |
| FamilyHub Deezer chart | Local `<STATE_DIR>/.deezer-chart.json` | Small JSON file maintained by `music_web/wrapped.py` | Daily when app runs | Local runtime snapshot | Adds a ranking boost for currently charted songs and artists. |

Notes on excluded sources:

- The full ListenBrainz raw listens dump is ~264 GB compressed and is not downloaded.
- MetaBrainz `canonical_data` (`https://data.metabrainz.org/pub/musicbrainz/canonical_data/`, CC0) provides precomputed canonical recording mappings. The builder deduplicates recordings directly by `(folded_primary_artist, folded_core_title)` during build selection, avoiding an extra multi-GB download.
- Spotify and Deezer catalogues have no public bulk dumps.
- All MetaBrainz dump URLs are public HTTPS resources. Store no credentials or API tokens in the repository or systemd units.

## Ranking, canonical collapse, and genres

1. **ListenBrainz incremental score:** Over the newest `N` non-empty days (default `--days 60`), read `track_metadata.mbid_mapping.recording_mbid` and user identifier, cap each user's contribution at `5` listens per recording so single-user replay loops do not dominate, and score `users * 10.0 + math.log1p(listens) * 5.0`.
2. **MusicBrainz signals:** Stream `track` and `isrc` once into a compact paged byte array indexed by recording ID (`has_isrc` bit + capped track count) so classic tracks with little recent ListenBrainz activity still survive selection. Enriched scoring adds `+4.0` when an ISRC exists, `min(recording_releases, 50) * 0.5`, and `min(release_group_releases, 100) * 0.2`.
3. **Deezer chart boost:** `+5000.0` for an exact folded `(artist, title)` match in `.deezer-chart.json`, and `+50.0` for a charted artist match.
4. **Filtering and canonical collapse:** Skip `video = true` recordings, data tracks, and empty titles. Keep a bounded candidate heap of size `max(limit * 2, limit + 2000)` during recording selection, enrich candidates with album/track/language metadata, and collapse duplicates by `(folded_primary_artist, folded_core_title)`. Collapse prefers an official studio Album (`release_group.type = 1`, no secondary type, `release.status = 1`, earliest year, clean non-live/remix title) over EPs, soundtracks, singles, compilations, live recordings, and remixes, while carrying forward the maximum popularity in the group and retaining variant names and `recording_alias` rows for search. Keep the top `N` songs (`--limit`, default `4000000`).
5. **Genres:** Normalize `genre` and `tag` names to NFKC lowercase with collapsed whitespace so case and punctuation variants never duplicate, and assign up to 3 genres per song in priority order: `recording_tag`, then `release_group_tag`, then `artist_tag`, ordered by vote count. Skip with `--no-genres`.

## SQLite schema and API routes

- `artists(id, mbid, name, sort_name, type, country, begin_year, end_year, popularity)` plus `artist_search` and FTS5 `artist_fts`.
- `albums(id, mbid, title, artist_id, year, type, track_count)` and `album_tracks(album_id, song_id, disc, position)`.
- `songs(id, mbid, title, artist, artist_credit, artist_id, album, album_id, year, length_ms, disc, track_number, isrc, language, genres, popularity)`.
- `names(id, song_id, artist_folded, title_folded, combined_folded, kind, weight, popularity)` plus indexes and external-content FTS5 `name_fts`.
- `build_state(key, value)` records `ready`, `schema_version`, `last_run`, `last_error`, `song_count`, `name_count`, `artist_count`, `album_count`, `limit`, `days`, `mb_snapshot`, `lb_snapshot`, and `genres_snapshot`.
- Authenticated read-only routes (`music_web/song_index_catalogue.py`, 120 requests/min per profile, no outbound network access):
  - `GET /api/songs/lookup?q=...` or `?artist=...&title=...`
  - `GET /api/songs/artists?q=...`
  - `GET /api/songs/artist/<artist_id>`
  - `GET /api/songs/album/<album_id>`

## Disk budget and server run

- Available server SSD free space: ~185 GB.
- Target final `.song-index.sqlite3`: ~5.0 to 6.5 GB at 4,000,000 songs with `artists`, `albums`, and `album_tracks`.
- Compressed dump cache: `mbdump.tar.bz2` (~7.8 GB) + optional `mbdump-derived.tar.bz2` + at most one day's ListenBrainz `.tar.zst` (~440 to 710 MB, deleted right after ingest). Passing `--clean-cache` removes remaining archives and `staging.sqlite3` after atomic publish.
- Staging SQLite + `signals.bin` + `.song-index.sqlite3.building`: ~12 to 18 GB during build.
- Peak disk during build: ~22 to 28 GB (within the 185 GB budget).
- Nightly systemd timer `familyhub-song-index.timer` runs `scripts/song-index-build.py` (with `song-index-common.py`, `song-index-lb.py`, `song-index-mb.py`, and `song-index-mb-parsers.py` alongside it in `/usr/local/lib/familyhub/`) at 02:15 local time with `--night-window`, resuming from staging checkpoints if 06:00 arrives before completion.

Manual server build command:

```sh
python3 /usr/local/lib/familyhub/song-index-build.py --config /etc/familyhub-music-web/config.json --days 60 --limit 4000000
```
