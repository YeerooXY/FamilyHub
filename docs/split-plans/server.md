# Server Python split plan

Source revision `6ffa34b14665c70306988c134d27efb47af62a26`. Estimates include imports and registration code. Each retained entry point counts toward the 500-line limit. Module names are relative to `music_web/` unless a different path is shown.

Follow [2.2.0 plan section 6](../PLAN-2.2.0.md#6-splitting-large-files-difficulty-3) and the existing `movies.register_movies` pattern. Reuse its `SimpleNamespace` context and `register(app, ctx)` convention for extracted route groups, as in `movie_torrents`, `movie_releases`, and `movie_catalogue`. Keep leaf functions as ordinary imports. The seams below come from a Python `ast` walk of each function, paired with `symtable` to distinguish closure cells from locals and globals. The map includes reads through nested callbacks, rebinding, and writes through containers. Inspect callback and method side effects as well, since AST assignments alone miss writes such as `scanner.save()`.

For each implementation step, add every new server module to `web_files` in `scripts/deploy-native-updates.py` so upload, change detection, backup, installation, and rollback include it. Preserve Flask endpoint names, methods, decorators, hook order, response shapes, and auth and CSRF exemptions. Compare the app's route map and hooks before and after each registration move. Lower the matching ceiling in `tests/test_file_sizes.py` after a partial split and remove it when the original file reaches 500 lines. Run each listed Python suite with `python -m unittest discover -s tests -p "test_xxx.py"` using its filename as the pattern.

## music_web/__init__.py

- `__init__.py` (~430 lines): Keep `create_app`, configuration defaults, Flask construction, intake loading and instrumentation, cross-area state wiring, the remaining feature registrations, and startup and shutdown sequencing.
- `music_auth.py` (~270 lines): Request guard, body bounds, rate limiter, session lookup and liveness, signed stream tickets, request presence and teardown, response headers, and core HTTP/API/CSRF handlers (343–551, 739–754, 4222–4226). Keep shared `ApiError` identity here and re-export it. Keep the existing guard-before-CSRF ordering.
- `music_profile_routes.py` (~225 lines): Password setup and verification, session issuance and logout, family connect/create/rename/select, playback state and preferences, and the browser login and index (553–736). Bring `ping` and `AuthUnavailable` with login and reuse `ProfileStore` and the auth helpers.
- `music_status_routes.py` (~230 lines): Playback diagnostic route and stage callback, stats/online/health handlers, `server_work`, and `worker_snapshot` (279–314, 1138–1287). Keep bounded snapshot wrapping at the original startup stage.
- `music_activity_routes.py` (~145 lines): Signed restart notices and playback activity, including history, profile playback updates, warmup and promotion (1010–1136). Keep notice expiry, nonce replay checking, and activity reads in this registration.
- `music_job_state.py` (~365 lines): Job creation, serialization, promotion, cancellation and retirement, cleanup worker, download progress, preview publication, settlement, bulk queue persistence/restore, and job status stream (327–341, 762–915, 1318–1424, 3294–3325, 4245–4265). Reuse job dictionaries and `job_changed`. Expose the restore call to startup. Own `preview_victims` and the shared phase text here, and keep the existing package-level `preview_victims` import.
- `music_job_routes.py` (~320 lines): Fetch, generation checks, queue and transitions, upload, cancel, job list/get and signed media (3194–3259, 3427–3441, 3859–3940, 3949–3999, 4120–4206).
- `music_acquisition.py` (~390 lines): Scratch accounting, budget and scanner, `work`, `analyze_job`, and `analyzing_job` (69–99, 1289–1316, 1461–1718). Keep upload failure labels and `AcquisitionDeferred` beside their consumers. Import `STEP_TEXT`, `DONE_TEXT` and `preview_victims` from job state.
- `music_dispatch.py` (~230 lines): Foreground priorities, worker limits and slots, queue and metrics callbacks, dispatch and enqueue/start (1720–1917). Reuse `ResourceGovernor` and `TransferResources`.
- `music_playlist_routes.py` (~290 lines): Playlist listing, artwork, preview, creation and editing, and radio start (1919–2180). Keep the existing playlist error handlers and export `visible_playlist` and `editable_playlist_owner` (2698–2705) to preparation and import.
- `music_playlist_preparation_routes.py` (~340 lines): Match/queue/prepare callbacks, imported playlist reader, `PlaylistPreparation` wiring, link lookup, import/prepare/match/recording/download routes and owner-helper consumer (2181–2298, 2657–2850).
- `music_catalogue_setup.py` (~290 lines): Catalogue review callbacks, replacement/undo, local lossless staging/replacement/purge, upgrade routes/finder, source scan registration and song-analysis/Opus warmer wiring (2299–2554). Keep replacement locks, source digest checks and archive semantics intact.
- `music_backlog.py` (~125 lines): Automatic playlist sweep and metadata tagging/vote inbox (2556–2655). Create and expose the existing stop event and thread. Start the playlist thread after queue restore as today.
- `music_search_routes.py` (~375 lines): Artist songs, recommendations, quick play, main/enriched search, and selection metadata (2852–3192). Preserve the shared recommendation/search LRU and the app-context worker cleanup.
- `music_library.py` (~350 lines): Saved-source validation/cache, record projection, dependency stamps, refresh and scan, history metadata and paged library (917–1008, 3470–3536, 3699–3857). Reuse `LibraryIndex` and its fallback scans.
- `music_library_workers.py` (~160 lines): Index reconciliation, loudness and finished-audio backfill, retry dictionaries and close hook (4275–4412). Reuse the index stop event for the scratch scanner and join the same index thread on close.
- `music_playback_routes.py` (~175 lines): Mobile encoding and warmer use, playback info/audio/source, recording download and lyrics (3538–3697). Keep the bounded encoder semaphore and existing GET/HEAD behavior.
- `music_library_additions.py` (~225 lines): Manifest counts, addition playlist and saved-entry projection, add/list routes (1429–1459, 3261–3292, 3327–3425, 3942–3947). Reuse job status SSE and bulk persistence.
- `music_folder_import.py` (~135 lines): Folder batch import worker, roots and progress/request files (4001–4118). Reuse the upload/acquisition pipeline and keep restart recovery.
- `music_artwork_routes.py` (~45 lines): Artwork route and its bounded cache/lock (3443–3468). Keep upstream response bounds and redirect refusal.

Shared state: Use one context per app, retaining `app.extensions["music"]` and its existing objects. Auth and profiles share `sessions` and `session_lock` (lookup expires sessions, login issues, logout revokes), `password_hashes` (setup writes, while auth and private-file gates read), `profile_store`, `catalogue_lock`, and resources. Job state, queue/routes, search supersession, library additions, folder import and workers share `jobs`, its `lock`/`job_changed`, job events, `dispatch_wake` and `backlog_wake`. Job transitions, preview eviction, promotion and cancellation write the same records. The dispatcher alone owns slot/worker-marker changes. Keep `bulk_revision`/`bulk_saved_revision` with save/restore and `cleanup_pending`/`cleanup_thread` with retirement. Acquisition and library additions share the addition-count cache and invalidate it under `addition_lock`. Search and recommendations write `search_cache`. Search also owns `searches` and writes `selections`, which job and playlist entry points read through `fetch_metadata`. Playlist, catalogue, library and backlog code share the stores, `radio_sources`, saved-source helpers, history and version services. Edits and workers write through existing locks, and index updates also come from replacements, imports, tagging, workers, and request refreshes. Keep late-bound `library_index` and the wrapped `server_work` on the context or behind getters. Keep `pending_scan` with its scan lock, `history_markers` with playback activity, and the restart timestamp pair with its lock. Wire later-defined callbacks before starting consumers and keep all intake hooks on the per-app intake instance.

Define and publish shared callbacks before binding a consumer that captures them. Use call-time context lookup where the governor calls dispatcher metrics, the dispatcher invokes acquisition, and acquisition looks up dispatcher priority and publishes through job state. Keep route decorators in each registration. Defer worker start to the original lifecycle points. The existing pre-index behavior still sees `library_index = None`, and request hooks and snapshots see the live replacement.

Tests: `test_music_web.py`, `test_family_profiles.py`, `test_security_review.py`, `test_native_music_api.py`, `test_http_dispatch.py`, `test_watch_together.py`, `test_files.py`, and `test_restart_notice.py` cover entry points, auth and request boundaries. Run `test_music_progressive.py`, `test_music_audio_profile.py`, `test_play_on_demand.py`, `test_mobile_audio.py`, `test_playback_resume.py`, `test_playback_takeover.py`, `test_listener_priority.py`, `test_priority_regressions.py`, `test_resource_governor.py`, `test_server_priority.py`, and `test_server_work.py` for scheduling, media and status. Run `test_music_playlists.py`, `test_playlist_imports.py`, `test_playlist_preparation.py`, `test_playlist_append.py`, `test_playlist_coauthors.py`, `test_catalogue_review.py`, `test_source_quality.py`, `test_lossless_upgrade.py`, `test_lossless_finder.py`, `test_library_index.py`, `test_library_loudness.py`, `test_listening_history_api.py`, `test_state_cache.py`, `test_music_recommendations.py`, `test_artist_songs.py`, and `test_quick_play.py` for the other groups. Compare full hook/endpoint parity, combined worker startup/shutdown and two independent apps explicitly. The focused suites leave gaps there. Keep `music_web.load_intake` patched at the factory. Retarget `ping` to `music_profile_routes.ping` and the whole-module `time` patch in `test_watch_together.py` to `music_auth.time` for rate limits. Retarget `profile` to the consuming `music_acquisition`, `music_library`, or `music_playback_routes` module, and `prepare_record` to `music_acquisition` or `music_library_workers`. Retarget `fetch_playlist`/`fetch_youtube_playlist` to `music_playlist_routes` or `music_playlist_preparation_routes`, `preferred_match` to `music_playlist_preparation_routes.preferred_match`, and the restart clock to `music_activity_routes.time.monotonic`. Class-method patches such as `GenreLabels.get` and `ListeningVersions.select` still work against the same class. For shared stdlib module patches such as artwork's `urllib.request.build_opener`, target the consuming module if its old alias is removed.

Order: 13. Extract artwork, diagnostics/status, and the other thin route groups first. Follow with playlist, library and catalogue helpers. Move job state, acquisition and dispatch after their callers use explicit dependencies. Extract auth/profile hooks and complete the startup/close split last.

Risk: high. Closure cells connect protected sessions, persistent writes, shutdown, cache refresh, and multiple concurrent worker paths.

## music_web/wordle.py

- `wordle.py` (~435 lines): Retain `WordPuzzles`, database migration, answer and activity reconciliation, day/reset clocks, and the public registration adapter. Keep `stats` and `standings` reads with the store.
- `wordle_rules.py` (~245 lines): Answer/guess dictionaries, answer selection, scoring and hard-mode feedback, information/grade/endgame analysis and review (32–39, 50–245).
- `wordle_insights.py` (~160 lines): `Finished`, summaries, rankings, per-member aggregates, and the pure round/recap calculation in `WordPuzzles.insights` (258–350 except the hard-rule predicate, and 745–786). Keep `WordPuzzles.insights` as a static alias.
- `wordle_routes.py` (~160 lines): Daily/family views, guesses, activity, overrides/preview, settings, recap and stats (793–928), plus existing `word_explanations.register` integration.

Shared state: Pass `puzzles`, `profiles`, `require_family`, `body`, `api_error`, `workspace`, `playing` and a live day callback to routes. Keep one answer lock, activity lock, in-memory database, disk database and `StateWriter` in `WordPuzzles`. Guess/activity and override/settings/recap routes update that instance through its methods. Keep answer/guess LRU caches with rules. Re-export existing helpers and types that callers import from `wordle`.

Tests: `test_wordle.py`, `test_wordle_insights.py`, `test_state_cache.py`, `test_word_explanations.py`, `test_wordle_source.py`, and `test_activity.py`. Retarget `accepted_guesses` patches in `test_wordle.py` to `wordle_rules.accepted_guesses` and use that lookup in store validation too. Preserve `wordle.current_day`, `datetime` and `monotonic` patches with a late day callback to routes. Existing suites cover fixture timing and state. Concurrent midnight rollover with a queued disk write is a gap.

Order: 9. Move pure rules and insights, then route registration. Check migrated/old progress and hidden family boards.

Risk: medium. Day selection, guess timers, and answer visibility share the same persisted state.

## music_web/source_quality.py

- `source_quality.py` (~440 lines): Retain `SourceQuality`, match policies, spectrum and measurement, scan exceptions, FFMPEG lock, register adapter and CLI entry point.
- `source_replacement.py` (~205 lines): Move `SourceCheckError`, `write_json`, `replace_saved` and `undo_saved` (84–85, 400–574). Re-export the same error class and transaction functions at the original import path.
- `source_quality_routes.py` (~245 lines): Move listing, report/explicit/batch replacement actions, and the queue consumer and scan loop (577–791), keeping enqueue and automatic selection together.

Shared state: Create the scanner and one `pending` queue as today. Routes/worker receive `scanner`, `pending`, `review`, `intake`, `admin`, `idle`, `busy`, `replace`, `undo`, `body`, `report_source`, `enabled`, `automatic_user` and the existing match policy. Scanner, actions and worker write scanner rows through `scanner.lock`, and share `scan_lock`, `replace_lock`, stop event and review automation budget. Transactions keep their existing journal, archive, rollback inputs and lock order. Preserve the FFMPEG lock and `ScanPaused` identity used by `song_analysis`.

Tests: `test_source_quality.py`, `test_song_analysis.py`, `test_catalogue_review.py`, `test_lossless_upgrade.py`, and `test_server_work.py`. `analyze`, `SCAN_BATCH`, and `subprocess.Popen` patches stay on `source_quality`. Point the archive-failure `shutil.move` patches to `source_replacement.shutil.move`. Tests exercise rollback on raised failures. Abrupt termination across the replacement/undo journal's publication steps remains a gap.

Order: 10. Move transactions first and verify rollback, then move the registration closure as a unit.

Risk: high. Replacement touches published audio, manifests and playlist references, and the scanner and replacement worker can overlap.

## music_web/audio_tracks.py

- `audio_tracks.py` (~405 lines): Keep path and inode checks, source matching, probing, FFmpeg commands, sidecar writing, episode pairing and the public register adapter (190–503).
- `audio_track_sync.py` (~155 lines): FFT plan, FFT/convolution, feature extraction and correlation/offset/speed estimation (60–187). Re-export test and caller-facing helpers.
- `audio_track_routes.py` (~330 lines): Source listing/cache, audio job restoration, status summaries, worker, sidecar job and verified source deletion (504–794). Return the existing `items` callback.

Shared state: Routes receive `cfg`, `body`, `allow`, `access`, and `audio_library`. Keep `jobs`, `state`, `busy`, catalogue/expiry, probe cache and both locks in the same route closure. Job start and worker completion both write `busy`. Worker and delete route share job records and persistence under `lock`. Cache refresh and source listing share `probe_cache` under `listing`. Continue using the canonical path/probe functions and roots, resolving patched helpers through `audio_tracks` at call time.

Tests: `test_movie_audio_tracks.py`, `test_audio_source_library_links.py`, `test_movie_subtitle_import.py`, `test_movie_subtitles.py`, and `test_movies.py`. Keep `audio_tracks.SOURCES`, `LIBRARIES`, `candidates`, `probe_audio`, `match_track` and `write_sidecar` lookup paths for existing patches. Verify start/restore of interrupted batches and concurrent listing/worker failure explicitly. Current fixtures cover offset, sidecar output and gated deletion.

Order: 8. Extract the DSP first, then move route registration with its worker and locks.

Risk: medium. Grant identity, inode validation and verified deletion protect completed downloads and library audio.

## music_web/playlist_preparation.py

- `playlist_preparation.py` (~345 lines): Retain `PlaylistPreparation`, shared slot admission, per-playlist operation creation, backlog sweep/retry and public methods (453–768).
- `playlist_operation.py` (~445 lines): Move the existing `_PlaylistOperation` lifecycle, import/page publication, match/download worker loops, `recheck_equivalent_reviews` and `record_attempt` (19–450).

Shared state: Operations receive the existing store, catalogue lock, wrapped prepare/match/read callbacks, download capacity, and backlog wake callback. `PlaylistPreparation` owns the shared condition, waiters, counters and backlog. Operations own their stop events and progress. Both write playlist entries through the same store/lock. Keep the two paths into the idempotent slot release callback and preserve the jobs-lock/condition acquisition order.

Tests: `test_playlist_preparation.py`, `test_playlist_imports.py`, `test_playlist_append.py`, `test_playlist_coauthors.py`, `test_resource_governor.py`, and `test_server_work.py`. Retarget `playlist_preparation.time.time` patches in import/operation tests to `playlist_operation.time.time` when testing operation timestamps. Leave backlog clock patches at their consumer. Existing mocked contention checks leave a gap for restart during provider page handoff with multiple real imports.

Order: 7. Extract the operation and its two helpers together, then verify fair admission, cancellation and retry.

Risk: medium. Early release and delegated download handoff interact with queue counters and persistent playlist progress.

## music_web/files.py

- `files.py` (~325 lines): Retain `register_files`, authenticated file and link-management routes, public share redemption, landing HTML, and the existing Flask endpoint names and exemptions (277–588).
- `file_store.py` (~275 lines): Move `Store`, `Upload`, `FileError`, path/name validation, quota accounting, SQLite owners/links and token operations (24–274). Re-export the existing names.

Shared state: Keep one `Store` per app and pass configuration to its constructor. Every route retains the same instance and its lock, SQLite connection and upload reservations. Upload, rename and delete update reservations/owners. Link creation, rename/delete, revoke and public redemption write link state. Keep path validation, quota reservation and open/publish under the existing guards. Preserve HEAD behavior and one-use semantics.

Tests: `test_files.py`, `test_security_review.py`, `test_family_profiles.py`, `test_file_sizes.py`, and the browser fixture `files_view.cjs`. Keep `music_web.files.open` in the upload race test because open/publication stays in the route. Exercise process interruption with a staged upload separately. The suite covers same-name conflicts, overlapping reservations, symlinks, expiry, ownership, and one-time/password shares.

Order: 6. Move the store and validators first and run the authenticated/public paths against the same database.

Risk: medium. Incorrect lock or path behavior could publish an upload into a renamed directory or allow a stale share.

## music_web/catalogue_review.py

- `catalogue_review.py` (~485 lines): Keep `CatalogueReview`, persistent queues, lookup/ranking helpers and `ReviewError` (1–483), plus a small register adapter.
- `catalogue_review_routes.py` (~115 lines): Move review queue, resolve-all, source reports/trimming, metadata edit/undo and the `ReviewError` handler (486–580).

Shared state: Pass one `review` plus `body`, `recording`, `admin`, `playlist_gaps`, `metadata_automatic`, `rate`, and the original `ReviewError` class. Routes and background tagging/source replacement write through `review.lock` and the existing review methods. Keep review data, retry policy and persisted records with the store.

Tests: `test_catalogue_review.py`, `test_music_web.py`, `test_source_quality.py`, and `test_play_on_demand.py`. Keep `music_web.catalogue_review.musicbrainz` and review-instance method patches as-is. Combined failure while a manual edit races an automatic vote is a gap.

Order: 3. Move the route group as one registration. Verify shared error handling with source-quality routes.

Risk: low. Routes delegate persistent work to the same review instance.

## music_web/resources.py

- `resources.py` (~490 lines): Retain stage tracking, `background_request`, `PriorityLane`, `ResourceGovernor`, `TransferResources`, `ProviderGate` and the single `PROVIDERS` map.
- `resource_platform.py` (~95 lines): Move environment/transfer limits, CPU and runtime capacity, process priority and FFmpeg command shaping (350–428). Import and re-export these helpers from `resources`.

Shared state: Platform helpers receive commands and options and read the environment/OS. Governor, transfer and provider gates keep one set of conditions and counters. Keep `_current`, `background_request` and `waiting` together so requests, worker observations and provider gates use the same context variables.

Tests: `test_resource_governor.py`, `test_listener_priority.py`, `test_server_priority.py` and `test_server_work.py`. Keep `resources.compute_capacity` as the governor's lookup and keep `threading.Timer` and provider-map patches. Move command-shaping `os.name`/`shutil.which` patch paths to `resource_platform`. Native Linux affinity, nice and I/O syscall behavior across supported architectures needs a real host check.

Order: 2. Extract the OS helpers together, then run the admission and command-shaping fixtures.

Risk: low. The split leaves admission, stage context, and shared provider gates in their existing owner.

## music_web/movie_import.py

- `movie_import.py` (~455 lines): Retain torrent option tracking, pending tracks and managed subtitle queries, hardlink/copy publication, audio/subtitle import application, the `MovieImport` journal and poll, and `start`.
- `movie_import_paths.py` (~175 lines): Move release/episode naming, `safe_parts`, `plan`, `release_files`, `related_files`, and their parsing constants (139–225, 315–375). Re-export the names used by torrent routes, audio tracks and tests.

Shared state: Path helpers receive torrent rows, file lists and resolved roots. They read the filesystem for matching and return existing tuples/maps. Publication remains in `movie_import`. `poll` and track import update one SQLite journal. `watch.read` rebinds its per-pass `opener` and uses `qb_url`/`qb`. Refresh uses `jellyfin_url`/`key`. The subtitle-managed callback reads the same DB using the same roots. Keep torrent hook lookup in the parent and preserve the directory, link and size checks before publication.

Tests: `test_movie_import.py`, `test_movie_subtitle_import.py`, `test_movie_audio_tracks.py`, and `test_movies.py`. Keep `movie_import.FREE_RESERVE`, `os.link`, `import_hungarian_audio`, `torrent_login`, and `record_options` patch targets. Poll tests cover restart/retry and collision paths with fixtures. Actual daemon reconnect and live qBittorrent/Jellyfin refresh are gaps.

Order: 5. Move the path helpers, then verify dry-run output, restart recovery, and completed-season mapping.

Risk: medium. A change to computed destinations could affect files already imported or seeded. Hardlink and atomic no-overwrite copy remain together.

## music_web/movie_catalogue.py

- `movie_catalogue.py` (~480 lines): Keep TMDB match/episodes/title/person/trailer/related routes, Seerr request/search/detail helpers, and the existing returned `source_details` callback.
- `movie_notifications.py` (~125 lines): Move `movie_notifications` and its nested timestamp/title callbacks (249–346) into `register(app, ctx)`.

Shared state: Notifications receive `allow`, `audio_library`, `body`, `cfg`, `movie_dismissals`, `request_user`, `seerr_call`, `cached_search`, `poster_key`, `posters_enabled` and `tmdb_get`. The title callbacks read the cache and profile-scoped services. The cache writer stays in `movies.cached_search`. Request submission still invalidates matching title keys under the same `search_lock` and no other module owns a second cache. Keep `source_details` assigned onto the parent context before torrent/release registration.

Tests: `test_movies.py`, `test_movie_related.py`, `test_movie_youtube.py`, `test_security_review.py`, `test_tmdb.py`, and `test_tmdb_stills.py`. Keep `music_web.movies.monotonic` for the shared cache and the `tmdb.search` patch at its shared module. Opener patches in these suites still intercept shared `urllib.request`. If the old alias is removed, patch the actual Seerr/TMDB opener lookup or shared `urllib.request.build_opener`. Episode notification scoping is covered. Completion feeds with mixed per-user rows and partial upstream failure need explicit checks.

Order: 4. Extract only notifications and exercise both checkpoint branches. Keep request/search helpers and their returned callback together.

Risk: low. One route moves with an existing grant lookup and Seerr callback, and its own per-request state.

## music_web/movie_subtitles.py

- `movie_subtitles.py` (~435 lines): Keep OpenSubtitles transport, query/hash selection, provider and quota handling, request/import orchestration, and the existing registration and sync routes.
- `movie_subtitle_sidecars.py` (~100 lines): Move `SubtitleError`, byte/SRT validation, `MAX_FILE`, `TIMESTAMP`, `SRT_START`, and sidecar existence/read/write (277–343 and their declarations). Re-export the names consumed by `movie_subtitle_import` and `subtitle_sync`.

Shared state: Sidecar helpers receive bytes, language, pinned folder descriptor, filename and existing owner/fingerprint information. They hold no closure state. On-demand download, sync and import still publish via the same validation and write helper, including expected-file checks and exclusive first publish. Keep provider instance(s), quota timers, lock, movie grant checks and the returned automatic provider in `register`. Retain the local imports around `subtitle_sync` and `movie_subtitle_import` to avoid import cycles.

Tests: `test_movie_subtitles.py`, `test_movie_subtitle_import.py`, `test_subtitle_sync.py`, and `test_security_review.py`. Move the `test_movie_subtitles.py` publication patch from `subtitles.os.link` to `movie_subtitle_sidecars.os.link`. Keep injected provider HTTP and `movie_subtitles.register` patches. Concurrent import versus sync against the same real library path remains a gap.

Order: 11. Move the sidecar primitives and shared error first, then verify sync, import fallback and no-overwrite behavior.

Risk: medium. Multiple writers share these primitives, and a descriptor or file-identity mistake would affect the wrong sidecar.

## music_web/movie_media.py

- `movie_media.py` (~445 lines): Keep `Grant`, `MediaUsage`, bitrate estimates, dismissal filtering, grant and library registration and media streaming.
- `movie_media_urls.py` (~85 lines): Move `clean_query`, `strip_base_path`, `playlist_urls`, `library_json` (95–145) and their shared regex/constants for allowed media paths and secret stripping. Re-export names needed by the parent and callers such as `ITEM`, `MEDIA_PATH` and `playlist_urls`.

Shared state: URL helpers receive resource, ticket, path prefix, usage ID or JSON as explicit values. Keep one grant table and lock behind `issue`, `live_grant` and `audio_library`. Issue and close mutate grants, library requests update usage stream IDs/connection, and the media response generator adds bytes under the same lock. Keep session-liveness, viewer, and grant checks on the route side.

Tests: `test_movie_media_playlist.py`, `test_security_review.py`, `test_movies.py`, `test_movie_subtitles.py`, and `test_movie_audio_tracks.py`. Preserve the `movie_media.datetime` patch for monthly usage and `movie_media.urllib.request.build_opener` for actual upstream calls. Existing tests cover redaction, grant scoping and synthetic playlists/ranges. Real Jellyfin HLS with a prefixed base path and live close during a segment transfer remains an integration gap.

Order: 1. Move URL and JSON helpers as one leaf. Verify playlist redaction/rewriting and grant boundaries.

Risk: low. Auth and shared grant state stay in place; URL validation and secret filtering move together.

## scripts/music-intake.py

- `scripts/music-intake.py` (~205 lines): Keep the standalone CLI, argparse dispatch, exported intake API and per-load state/injection points. Bind extracted implementations at the existing entry names.
- `intake_items.py` (~425 lines): Filesystem/path checks, hashing, safe inputs, probe, decode/tag/packet validation, manifest and staging helpers, plus stage/trim/import commands (58–118, 179–363, 1303–1441).
- `intake_youtube.py` (~365 lines): Video ID, query/ranking and pool construction, request pacing/cooldown and metadata search (367–697).
- `intake_fetch.py` (~350 lines): Media retry/expiry, resolved audio cache, metadata warmup, fetch/download, progressive fetch orchestration and preview entry points (700–905, 1174–1300).
- `intake_process.py` (~350 lines): Executable resolution, bounded subprocess runner, platform process-tree handling, permit, HLS command and preview pump (122–176, 908–1171).

Shared state: Keep per-loaded-script `CONTROL`, `YOUTUBE`, search cache and lock, resource/command hooks and public exception identity. Pass a live reference to the entry module's namespace to stateful implementations and bind its explicit first argument at the exported entry points. Use ordinary imports/aliases for pure helpers. This keeps `verified_hashes.install`'s `sha256_file` replacement, server hook assignments, and call-time test patches visible without a process-global provider gate or copied state. Search and warm/fetch share the existing cache and gate, subprocess helpers obey the same thread-local cancel/budget/priority, and staging/import share manifest and publication helpers. Keep pump callbacks local to the pump (reader writes `first_byte_at` and reports errors, writer feeds the encoder). Keep `scratch_guard.budget`'s `checked` cell with its context manager.

Tests: `test_music_intake.py`, `test_youtube_requests.py`, `test_music_progressive.py`, `test_listener_priority.py`, `test_resource_governor.py`, `test_verified_hashes.py`, `test_finished_audio.py`, and `test_listening_versions.py`. Existing patches on the loaded intake module (`CONTROL`, `YOUTUBE`, `SEARCH_CACHE`, `tool`, `run`, `spawn`, `probe`, `tag_copy`, `load_item`, `finish`, `fetch_audio`, `youtube_run`, pump/command names, and `sha256_file`) should still hit live lookups. Retarget any tests of private implementation details to the module that now owns them. Exercise direct `--help` and synthetic stage/import from an unrelated working directory, path loading under different spec names, two independently loaded scripts, and a local install/rollback layout. The unit suites cover isolated commands and server integration, with gaps for standalone installed imports/rollback and real provider and process cleanup behavior.

Order: 12. Extract item helpers, then process helpers, search and fetch/preview. Put the four helper files in `music_web/` and list them in `web_files`. Use the existing spec-loader technique to resolve `../music_web` in the repository or `mobile/music_web` in the installed layout relative to the CLI file. Load the stdlib-only helpers without importing the Flask package in the CLI runtime. Check the existing launcher, `CLI_PATH` and any alternate provisioned path before splitting. An alternate CLI copy must ship with the same helper layout. Preserve upload/backup/rollback for the script and companions together.

Risk: high. The CLI runs standalone and as a per-app dynamically loaded module. Publication integrity, cancellation, per-app scheduling and live monkeypatches depend on where names are resolved.

## Order of work

Start with leaves and isolated registrations, then move shared workers and the app factory. The module shown in each row is the first extraction for that file.

- `movie_media_urls.py` (~85 lines): 1. `music_web/movie_media.py`
- `resource_platform.py` (~95 lines): 2. `music_web/resources.py`
- `catalogue_review_routes.py` (~115 lines): 3. `music_web/catalogue_review.py`
- `movie_notifications.py` (~125 lines): 4. `music_web/movie_catalogue.py`
- `movie_import_paths.py` (~175 lines): 5. `music_web/movie_import.py`
- `file_store.py` (~275 lines): 6. `music_web/files.py`
- `playlist_operation.py` (~445 lines): 7. `music_web/playlist_preparation.py`
- `audio_track_sync.py` (~155 lines): 8. `music_web/audio_tracks.py`
- `wordle_rules.py` (~245 lines): 9. `music_web/wordle.py`
- `source_replacement.py` (~205 lines): 10. `music_web/source_quality.py`
- `movie_subtitle_sidecars.py` (~100 lines): 11. `music_web/movie_subtitles.py`
- `intake_items.py` (~425 lines): 12. `scripts/music-intake.py`
- `music_artwork_routes.py` (~45 lines): 13. `music_web/__init__.py`

Shared state: Finish each file with one owner for every cache, gate and lock, and carry the same state through registrations and install/rollback.

Tests: Run the suites named in each section and `test_file_sizes.py` after each file. Run `python -m unittest discover -s tests` after all 13 splits, along with the local install/rollback and entry-point checks above.
