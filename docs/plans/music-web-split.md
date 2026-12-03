# Splitting `music_web/__init__.py`, 3 Dec 2026

`create_app` is one closure of about 3,800 lines. Its routes and helpers share dozens of local names (`cfg`, `ws`, `lib`, `app`, locks, caches, `library_index`, `playback_devices`, and more). The repo's existing pattern for modules that were already moved out is `register(app, <named dependencies>)`, for example `better_quality.register`, `home_albums.register` and `leaderboard.register`. The plan continues that pattern, one group at a time, with the tests green after each step.

## Rules
- A moved function keeps its behaviour. The tests patch some names on the package (`music_web.load_intake`, `music_web.ping`, `music_web.scratch_size`, `fetch_playlist`, `profile`, `prepare_record`), so `__init__.py` keeps importing those names and `create_app` keeps calling them through the package namespace.
- Dependencies are passed as named arguments, never read from a hidden global.
- One group per commit, `python scripts/run-server-tests.py` with 0 new failures, and the ceiling in `tests/test_file_sizes.py` lowered.

## Stages, safest first
1. **Done: module-level pieces** (about 130 lines): `app_settings.py` (limits and `DEFAULTS`), `app_text.py` (job and HTTP messages), `app_errors.py` (`ApiError`, `AuthUnavailable`), `scratch.py` (`scratch_size`, `preview_victims`). `load_intake` and `ping` stay because tests patch them.
2. **Pure helpers inside `create_app` that use no shared state** (lines near `meta`, `public`, `source_signature`, `playlist_name`, `visible_playlist`, `history_metadata`): move to modules as plain functions.
3. **Small route groups with few dependencies:**
   - profile and session routes (`/api/connect`, `/api/profiles`, `/api/profile/*`, `/login`, `/logout`): needs `cfg`, `profile_store`, the password hashes and lock, `establish_session`.
   - playback diagnostics and activity (`/api/playback/diagnostics`, `/api/playback/activity`): needs `playback_devices`, `playback_diagnostics`, `resources`.
   - server admin routes (`/api/server/upgrades*`, `/api/server/stats*`, restart notice).
4. **Playlists** (`/api/playlists*`, `/api/radio`, playlist matching and artwork helpers, about 600 lines): needs `playlist_store`, `ws`, `lib`, search and match helpers.
5. **Library and playback sources** (`/api/library/*`, `/api/artwork`, `library_record`, `mobile_record`, scan helpers): depends on `library_index` and the saved-source cache.
6. **Jobs and uploads** (`/api/jobs*`, `/api/uploads`, folder import): shares job state with the acquisition engine.
7. **Acquisition engine** (`work`, `drain`, `resource_queue`, budgets, `publish_assets`): the most shared state and many threads. Last, and only with a small context object holding the shared locks and caches, written first and tested alone.

## Related
- `scripts/music-intake.py` (1,487 lines) is patched by name in `tests/test_music_intake.py` and others. Split it only after `__init__.py`, with the same re-export rule.
- `music_web/static/app.js` (2,019 lines) needs a loading change as well.
