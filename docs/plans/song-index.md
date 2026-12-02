# Song name index

Local SQLite catalogue of the top 3 to 5 million most listened-to recordings (default `4,000,000`), stored at `<STATE_DIR>/.song-index.sqlite3` (falling back to `<WORKSPACE>/.song-index.sqlite3`). Song search and Quick play can resolve `(artist, title)` pairs and title queries locally without calling YouTube first.

## Datasets, sizes, and licences

| Source | Endpoint | Format and size | Update cadence | Licence | Use in builder |
|---|---|---|---|---|---|
| MusicBrainz core dump | `https://data.metabrainz.org/pub/musicbrainz/data/fullexport/` (`LATEST` -> `YYYYMMDD-HHMMSS/mbdump.tar.bz2`, `SHA256SUMS`) | PostgreSQL `COPY` TSV inside `.tar.bz2`, ~5.5 to 7 GB compressed | Twice weekly | CC0 1.0 Universal (public domain) | Streams `recording`, `artist_credit`, `artist_credit_name`, `recording_alias`, `isrc`, `release_group`, `release`, `release_country`, `medium`, `track` directly from the archive without full extraction. |
| ListenBrainz public dump | `https://data.metabrainz.org/pub/musicbrainz/listenbrainz/fullexport/` (latest `listenbrainz-dump-*-full/listenbrainz-public-dump.tar.zst`, `SHA256SUMS`) | `.tar.zst` archive containing aggregated popularity tables (`recording_mbid`, `total_listen_count`, `total_user_count`) | 1st and 15th of each month | CC0 1.0 Universal (MetaBrainz requests financial support for commercial use; family use is free) | Streams recording popularity aggregates instead of the much larger raw listens dump or the rate-limited HTTP API. |
| FamilyHub Deezer chart | Local `<STATE_DIR>/.deezer-chart.json` | Small JSON file maintained by `music_web/wrapped.py` | Daily when app runs | Local runtime snapshot | Adds a ranking boost for currently charted songs and artists. |

Notes on excluded sources:

- `mbdump-derived.tar.bz2` is licensed under CC BY-NC-SA 3.0 US and is not downloaded. Release dates come from `release_country` in the CC0 core dump, and popularity comes from ListenBrainz.
- MetaBrainz `canonical_data` (`https://data.metabrainz.org/pub/musicbrainz/canonical_data/`, CC0, ~23M rows) provides precomputed canonical recording mappings. The builder deduplicates recordings directly by `(folded_primary_artist, folded_core_title)` during top-N selection, avoiding a third multi-GB download.
- Spotify and Deezer catalogues have no public bulk dumps.
- All MetaBrainz dump URLs are public HTTPS resources. Store no credentials or API tokens in the repository or systemd units.

## Ranking and deduplication

1. **ListenBrainz base score:** `total_user_count * 10.0 + math.log1p(total_listen_count) * 5.0`. Weighting unique listeners (`total_user_count`) prevents single-user replay loops from inflating obscure recordings while preserving play-count ordering for ties.
2. **Metadata signals:** `+2.0` when the recording has at least one ISRC, plus `min(release_count, 50) * 0.25` for recordings appearing on multiple releases. These also rank un-scrobbled MusicBrainz entries when ListenBrainz counts are missing or small.
3. **Deezer chart boost:** `+5000.0` for an exact folded `(artist, title)` match in `.deezer-chart.json`, and `+50.0` for a charted artist match.
4. **Filtering and canonical collapse:** Skip `video = true` recordings and empty titles. Keep a bounded candidate heap of size `max(limit * 2, limit + 1000)` during the recording scan, enrich only those candidates with ISRC, aliases, album, and earliest release year (preferring official albums over singles/compilations when choosing display album), then sort by `popularity DESC, (isrc IS NOT NULL) DESC, (year IS NOT NULL) DESC, rec_id ASC` and keep the top-ranked recording per `(folded_primary_artist, folded_core_title)` up to `N` (`--limit`, default `4000000`).

## SQLite schema

- `songs(id, mbid, title, artist, artist_credit, album, year, length_ms, isrc, popularity)`
- `names(id, song_id, artist_folded, title_folded, combined_folded, kind, weight, popularity)` with folded primary artist/title, full credit, core title without remaster/upload noise, `&` / `and` spelling variants, and MusicBrainz `recording_alias` rows.
- Indexes: `song_names_pair`, `song_names_title`, `song_names_combined`, plus external-content FTS5 `name_fts(artist_folded, title_folded)` using `tokenize='unicode61 remove_diacritics 2'` and `prefix='2 3'`.
- `build_state(key, value)` records `ready`, `last_run`, `last_error`, `song_count`, `name_count`, `limit`, `mb_snapshot`, and `lb_snapshot`.

## Disk budget and server run

- Available server SSD free space: ~185 GB.
- Target final `.song-index.sqlite3`: ~4.5 to 5.5 GB at 4,000,000 recordings (~6.0 to 6.8 GB at 5,000,000), under the 8 GB ceiling.
- Compressed dump cache (`mbdump.tar.bz2` + `listenbrainz-public-dump.tar.zst`): ~10 to 15 GB. Passing `--clean-cache` removes downloaded archives and `staging.sqlite3` after atomic publish.
- Staging SQLite + `.song-index.sqlite3.building`: ~10 to 14 GB during build.
- Peak disk during build: ~25 to 30 GB (well within the 185 GB budget).
- Estimated server build time (`nice 19`, idle I/O, one CPU kept free): 5 to 20 minutes for checksum-verified resumable downloads plus 45 to 120 minutes for streaming parse, enrichment, and FTS5 indexing.
- Nightly systemd timer `familyhub-song-index.timer` runs `scripts/song-index-build.py` (with `scripts/song-index-common.py` alongside it in `/usr/local/lib/familyhub/`) at 02:15 local time with `--night-window`, resuming from staging checkpoints if 06:00 arrives before completion.

Manual server build command:

```sh
python3 /usr/local/lib/familyhub/song-index-build.py --config /etc/familyhub-music-web/config.json --limit 4000000
```
