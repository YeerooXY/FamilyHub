# FamilyHub 2.2.0 plan

Decisions come from [ROADMAP.md](ROADMAP.md). Concept images are in `.local/2.2.0-concepts/`. Each item lists what exists, what is left and what blocks it. Order follows dependencies; difficulty is 1 (small) to 5 (large).

State on 31 December 2026: sections 1 and 2 and the administrator's screen of section 4 are built and wait for a release (see [ROADMAP.md](ROADMAP.md)). Sections 3, 5, 6, 8, 9, 11, 12, 14 and 15 have shipped, sections 10 and 16 as part of the leaderboard, and section 7 as the administrators' page for better recordings. Section 13 is still a gap. The texts below are the plan as it was written.

## 1. Watch together (difficulty 5)

Exists: the server. `music_web/listening/watch_together.py` holds private in-memory rooms (create, invite, join, leave, state with a revision cursor, per-person break state, chat, credits flag, end) and `tests/test_watch_together.py` covers it. It ships on the server with 2.1.1 and nothing calls it yet.

Left:
1. Client API for rooms and a poll or push loop for the state revision. Reuse the connection and retry rules of the Listen Together screens.
2. Synced playback in `wwwroot/movies.js`: one controller sets play, pause and seek; others follow with drift correction. Resume after a break only when every person is ready.
3. Full-screen layout (concept B, `watch-B-fullscreen-player.png`): the viewer pill with avatars and the Invite button show on pointer movement only, under the existing wake-on-real-movement rule.
4. Break button with the toilet symbol (`watch-break-toilet.png`, approved) and the per-person ring card (`watch-break-ready.png`).
5. Chat bubbles with the sender's avatar (`watch-chat-bubbles.png`): nothing shows until someone writes; bubbles also show over a full-screen film.
6. Invite flow from a film or episode screen and a join prompt for the invited profile.
7. Tests for each state on four profiles (desktop Chromium, Mac Safari, Android Chrome, iPhone Safari; say which are emulated).

Blocks: a Meshy concept for every new element that has none yet (invite button, join prompt, viewer pill states) before building. Owner approves them.

## 2. End-of-session screen (difficulty 3)

Design: concept A (`end-of-session-A-choice-tiles.png`). Full screen, shown once the credits start rolling. Actions: Watch next (next episode, or pick another film), Rate the movie, Quit the session.

Exists: the server's credits flag in the room state.

Left: detect credits start in the player (chapter data or the last minutes), the screen, the rating call, the next-episode lookup. Depends on item 1.

Open: whether the rating also appears when watching alone.

## 3. Wordle group results (difficulty 3)

Design: concept A (`wordle-results-A-four-boards.png`). Full screen; the big board is the winner's; the others stack in a column that scrolls downward with words, times and badges.

Exists: the family boards with review data (finished boards show to finished players since 2.1.1), the explanation popup.

Left: the full-screen view, opened from the results; keep focus and the reveal rules (full results wait for everyone). Independent of items 1 and 2, so it can ship first.

## 4. Wordle after-puzzle extras (difficulty 2)

Exists: the server (`word_explanations.py`: definitions from dictionaryapi.dev with Wiktionary backup, Hungarian translation, Wikipedia picture or Meshy drawing for tangible objects) and the popup in the app.

Left: check the sources against real words; Argos Translate offline for Hungarian on the server; a small admin screen to choose a day's word, text and picture (today only the API and the files do it). Special days so far: 1 December (lunda) and 18 December (pigon), both installed with a picture.

## 5. Quick play redesign (difficulty 2)

Concept B (defaults first, Customise second) is on `paddock/task-5845d9d9`. The owner wants to see it before it ships.

## 6. Splitting large files (difficulty 3)

One area at a time with tests and separate commits: `music_web/__init__.py`, `wwwroot/movies.js`, `Pages/Music.razor`, `scripts/music-intake.py`. Behaviour stays identical.

Method for `movies.js` (1 Dec 2026): `openMovies` is one 5,600 line closure, so a section moves out only when it can take its few shared variables as a context object. `.local/spike/split_customise.py` is the pattern: shared helpers go to a module, the section becomes `createX({...})`, and the tests for that screen prove nothing changed. A dependency map (every inner function, its size, which closure variables it reads and writes) comes from parsing the file with acorn; the biggest are `play` (930 lines, 61 shared names, 13 written), `openSeries` (716 lines, 71 shared names) and `externalResults` (300 lines).

Done: `movie-dom.js` (el, button, select, icon) and `movie-customise.js` (the Customise Home sheet, 215 lines). `movies.js` is 5,799 lines.
Next, in order of fewest shared names: shelf and card drawing (`shelfLane`, `card`, `continueMenu`, `renderCast`), the download queue (`renderDownloadQueue`, `updateDownloads`), the hero banner, search results (`externalResults`), then `openSeries` and `openPerson`, and last `play`, split along the engine seam so a native player can replace the web one.

## 7. Lossless upgrades for weak songs (difficulty 4)

Listening tests (30 Nov 2026, blind A/B with loudness matched, owner as listener): YouTube Opus (about 130 kbps) against lossless was indistinguishable. A 65 kbps, 22 kHz MP3 against lossless scored 8 of 8. 128 kbps library MP3s against lossless were audible in most songs; part of that is the older, quieter master against the 2011 remaster, so a same-master test (FLAC re-encoded to 128 kbps) is part of the comparison page. Test pages and files: `.local/ab` (not committed).

Library survey: 12,329 files. 641 lossless, 4,021 MP3/AAC at 201 kbps or more, 2,880 at 141 to 200, 2,402 Opus from YouTube, 2,311 at about 128 kbps, 74 at 96 kbps or less.

Agreed design:
- Targets in order: the 74 files at 96 kbps or less, then the 128 kbps tier by album. Skip YouTube Opus and anything at 192 kbps or more.
- Public torrents only. The private tracker is used only if no public copy exists.
- The server searches for a lossless copy of the album, matches artist, album, track title and duration within a few seconds, and writes a proposal. Nothing is swapped automatically.
- The admin approves each proposal on the admin page with a one-tap old-against-new preview, one by one or per album.
- The old file is kept for 30 days for undo. The torrent keeps seeding until it reaches its goal.
- A swap can change the master (remaster against the original). The proposal says so when the loudness differs by more than 2 dB.
- First step: a prototype for one weak song, end to end.

Spike result, Windows (30 Nov 2026, branch `spike/transparent-webview`, capture scripts in `.local/spike`): a native `MediaElement` plays behind the `BlazorWebView`, but making the WinUI WebView2 transparent (`DefaultBackgroundColor` alpha 0, `color-scheme` cleared) only reveals the window backdrop. Neither the video nor a plain XAML box behind it shows through, so the "web interface over a native video in one window" design fails on Windows with the stock MAUI control. Not yet tested: Android and iPhone (expected to work), a separate video window behind a transparent top-level web window, and native controls on Windows. Fallback for the soundbar: a "play with original sound" button that opens the film in mpv.

## 8. Three release choices instead of a list (difficulty 4)

Owner, 1 Dec 2026: the release list is too long and several choices were wrong. Show three picks and hide the rest behind "Show all releases". There is no 8K screen, so 8K never appears.

- **Best quality:** the highest quality score among releases with at least 10 seeders that should finish within 2 days. Usually the biggest, often a remux.
- **Best middle:** the best score among releases of roughly 15 to 35 GB (a 4K x265 HDR encode with a sound bitrate).
- **Budget:** the smallest release that still clears a quality floor, sized for a phone or a short wait.
- Parse the title for resolution, source (remux, Blu-ray, WEB-DL, WEBRip), codec, HDR or Dolby Vision, sound (TrueHD Atmos, DTS-HD, DD+ Atmos), release group, size per minute, and the AI upscale flag. Exclude AI upscales, interpolated 48 or 60 fps releases, camera copies, fan edits and 8K.
- Estimate the wait from size, seeders and the measured line (about 10 MB/s down).
- Each pick says in plain words what it is and how long it takes. If two slots would pick the same file, show two.
- Language and subtitle preferences (Hungarian audio) raise a release's score.

## 9. Updates that arrive by themselves (difficulty 3)

Status, 1 Dec 2026: Windows and Android pre-download is built (`BackgroundUpdate`, `AppUpdater.PrepareAsync`); the Settings toggle "Download updates in the background" is on by default. Silent Android install and the iPhone Shortcuts automation are not tested on a device.

Owner, 1 Dec 2026: people are reluctant to update.
- Windows: download, verify and unpack the update in the background while the app is idle, then apply it when the app closes. A setting turns it off; it never runs during playback.
- Android: download the package in the background so the update is one tap. Android 12 and later can install without a prompt when the app installed the previous version itself, so test that on the family's phones.
- iPhone: SideStore cannot be driven from the app. An iOS Shortcuts automation that runs the existing update shortcut on a schedule is the closest.

## 10. Wordle statistics on the leaderboard (difficulty 3)

Owner, 1 Dec 2026: move the Wordle statistics out of the Wordle screen into the Leaderboard screen. Extract the statistics page of `DailyWordle.razor` into its own component, mount it on the Leaderboard under the Wordle card, and remove the Statistics button from the Wordle header.

## 11. Performance metrics (difficulty 3)

Owner, 1 Dec 2026: log performance so we can see which parts are heavy and how much data each screen asks for, and keep that in the new version. Measured by hand so far (`tests/perf_screen_changes.cjs`, emulated Pixel 7): Search to Playlists 265 ms, Playlists to Home 356 ms, Album to Home 337 ms with 5 to 7 slow frames each; start to Home 2.2 s; 84 requests, 691 KB JavaScript and 495 KB CSS at start.

What is recorded, always aggregated and never with names, ids, search text or song titles:
- **Server:** every request by route template (`GET /api/playlists/<pid>`, not the id): count, median and 95th percentile time, bytes sent and received, error count, per hour for 7 days. Requests slower than 1 s are logged as one warning line with the route and time.
- **App, per screen change:** time from the tap (or key) to the screen being painted twice, long tasks (over 50 ms) and their blocking time, slow frames (over 33 ms), by screen name.
- **App, per server request:** the same route templates as the server, as the app sees them: time, bytes down, bytes up, failures. This is the data cost of each screen.
- **App, start:** time to Home, JavaScript and CSS size and file count, DOM nodes, memory.
- Sent in one small batch (16 KB at most) about every 10 minutes and when the app goes to the background, only on a connection that is not metered, through the same sign-in as every other request. A switch in Settings turns it off.
- Shown on the admin page under a Performance section: heaviest routes by total time and by bytes, slowest screens per platform and version, and a comparison of the last two app versions.

API contract (the server and the app are built against this):
- `POST /api/client-metrics`, signed-in profile, CSRF as usual, at most 16 KB, at most 6 per hour per profile. Body: `{"version": "2.2.0", "platform": "android", "install": "<random id made on the device>", "period_s": 600, "screens": {"search": {"n": 12, "p50": 80.2, "p90": 140.0, "max": 300.0, "long_tasks": 1, "blocking_ms": 70.0, "slow_frames": 3}}, "requests": {"GET /api/library": {"n": 4, "p50": 220.0, "p90": 400.0, "bytes_in": 123456, "bytes_out": 300, "errors": 0}}, "start": {"to_home_ms": 2100, "js_kb": 691, "css_kb": 495, "js_files": 26, "css_files": 32}, "memory": {"heap_mb": 9.5, "dom_nodes": 1211}}`. At most 64 screens and 64 requests; names match `^[A-Za-z0-9 /{}<>._:-]{1,80}$`; numbers are finite and not negative. Answer 204.
- `GET /api/server/perf`, admins only: `{"since": "...", "server": {"routes": [{"route": "GET /api/library", "n": 120, "p50_ms": 12.0, "p95_ms": 80.0, "bytes_out": 5400000, "bytes_in": 20000, "errors": 0}]}, "clients": [{"platform": "android", "version": "2.2.0", "received_at": "...", "installs": 3, "screens": {...}, "requests": {...}, "start": {...}}]}`.

Method after every split or release: run `tests/perf_screen_changes.cjs` before and after and compare with `tests/perf_compare.cjs` (differences under 10 to 15 percent are noise). On a real phone: enable WebView debugging, `adb forward tcp:9222 localabstract:webview_devtools_remote_<pid>`, then `--cdp http://127.0.0.1:9222 --cpu 1`.

## 12. A film name index, so every name finds the film (difficulty 4)

Owner, 1 Dec 2026: people call a film by other names ("Star Wars 6", "Star Wars Episode VI", "Return of the Jedi"). Searching by whatever was typed loses releases, and the film's card should already be there while typing.

Measured on the live indexers (1 Dec 2026, one film per row, share of all releases found by that query):
- Return of the Jedi, 207 releases in total: "Return of the Jedi 1983" finds 89 percent, "Star Wars Return of the Jedi" 74, "Star Wars Episode VI" 64, "Star Wars Episode 6" 9, **"Star Wars 6" 1**, the Hungarian title 0.
- Terminator 2, 166 releases: "Terminator 2 Judgment Day 1991" finds 99 percent, "Terminator 2 Judgment Day" 98, **"Terminator 2" 16**, "T2 Judgment Day" 0, the Hungarian title 0.
- Lord of the Rings 3, 194 releases: "Return of the King 2003" finds 95 percent, **"LOTR 3" 10**, "Lord of the Rings 3" 8.
No single query finds everything, and the official title with the year is best. So the search must ask with several names and merge.

How big: the public TMDB export lists 1,281,002 films (1,214,285 without adult and video-only entries). Films with popularity 1 or more: 58,150; 2 or more: 16,266; 5 or more: 3,697. Titles alone for all films take 35 MB.

Design:
- One SQLite file with full-text search in the server state folder (not folders by letter: A to Z, decade, genre and collection are only different views of the same table). Tables: films (TMDB id, IMDb id, title, original title, year, runtime, popularity, collection and its order, poster path, genres) and names (film, name, kind, language).
- Two tiers. Tier 1, the 58,000 most popular films: fetched with one TMDB call each (`append_to_response=alternative_titles,translations,external_ids`), about an hour at a polite rate, done inside the night window. Tier 2, the other 1.2 million: names only from the daily export file, no calls; a film is enriched the first time it is searched or opened.
- Alias maker: from every name it adds the other spellings (Roman and Arabic numbers, "Episode", "Part", colons, "and" and "&", leading "The"), and from a film's place in its TMDB collection the numbered forms ("Star Wars 6", "Terminator 2", "LOTR 3").
- The app: typing a name asks the index first, so the card with poster, year and title is there before any source search, library or not. Pressing the sources button then searches with the official title and year, the original title and year, and the two best aliases, merges the answers by release hash, and keeps releases whose name matches the film by year, title words or IMDb id.
- **Series count too (checked 1 Dec 2026):** TV is a separate TMDB export with 238,259 series (popularity 1 or more: 94,688; 2 or more: 60,538; 5 or more: 25,535). Family Guy ranks 31st, Friends 20th, Misfits about 4,000th (popularity 21). So the two files together are about 1.5 million titles; tier 1 is about 120,000 detail calls (movies 1 or more, series 2 or more, plus the Hungarian titles below).
- **Rate limits:** tier 1 runs at 10 requests a second (TMDB allows about 50), backs off on a 429 and on the Retry-After header, stops at 06:00 and resumes the next night. At that rate 120,000 calls take about 3.5 hours, so it fits in one night; the order below means the useful part is done in the first minutes.
- **Order of enrichment (what we are likely to watch first):** 1. every title in the Jellyfin library, requests, downloads, watch history and favourites; 2. the rest of the collections and franchises those belong to; 3. every Hungarian title (TMDB lists 550 Hungarian-language series and 4,550 films, 496 series and 4,967 films made in Hungary, many with popularity far below 1, such as Frizbi 0.2 and Híradó 0.1); 4. everything else by popularity, highest first.
- **Hungarian names:** TMDB carries Hungarian translations (searching "Jóbarátok" finds Friends, "Született feleségek" finds Desperate Housewives, "Szívek szállodája" finds Gilmore Girls), so the names table keeps every `hu` translation. Local shows missing from TMDB, or only under another name, such as "A Hajsza" (the Hungarian version of The Chase) and "Ki mit tud", need the local layer below.
- **Local names layer:** (a) names learned from use: the name someone typed when a download worked, the names in the Jellyfin library, and the names on releases we grab are added as aliases of the film they matched; (b) custom entries: an admin (later any profile) can add a title that has no TMDB entry, with its name, year, kind and the search terms to use on the trackers, and add an alias to any film; (c) when a search finds no card, the app offers "Add this title" with the typed name filled in. Entries without a TMDB id show as cards too.
- Accent folding: "jobaratok" finds Jóbarátok, "Szomszedok" finds Szomszédok.
- Night window: heavy work (index refresh, the daily export, tier 1 enrichment, big downloads and their retries) runs between 00:00 and 06:00. Done on 1 Dec 2026 for downloads: qBittorrent now runs with no limit from 00:00 to 06:00 and at 3 MB/s by day, with no upload cap (an old "alternative speed" setting had capped upload at 10 KB/s all day).

## 13. Known gap: Hungarian TV shows have no source

Checked 1 Dec 2026, owner's examples: Házasság első látásra (TV2), Most Wanted - A hajsza (RTL), A visszavágó - Kapj el, ha tudsz! (RTL).
- **Names:** all three are in TMDB (ids 249569, 305242, 338340), so the film index gives them cards and Hungarian names.
- **Torrents:** our Prowlarr has 8 English public indexers and one Romanian private one (CZTeam); a search for each show returns no release. The usual Hungarian tracker, nCore, is not available to the family, so this stays empty until the family gets access to some Hungarian tracker.
- **Videa:** its search returns news articles and promo clips, not episodes.
- **YouTube:** the official TV2 Magyarország and RTL channels post trailers and 10 to 16 minute best-of clips; the 37 to 48 minute videos are third-party commentary compilations. No full episodes.
- **TV2 Play and RTL+:** protected streams. Recording them means getting around DRM and the services' terms, so it is not planned.
- **Possible fallbacks, not built:** the show's card offers an "Open in TV2 Play" or "Open in RTL+" link with the external-link mark. It works on phones (the system opens the service's own app or page) and on the PC, but not on the LG television, where our app cannot launch another app. Official clips from YouTube can be added as extras on the card.
- **Revisit when:** a Hungarian tracker becomes available (add it in Prowlarr; the index and the multi-name search already cover Hungarian titles) or one of the channels starts posting full episodes.

## 14. Compact music lists

Send `lite=1` to opt in. Both compact responses include top-level `"lite": true` and have their own ETags. Full library lists support `genre_filters=1` with either response shape. Library searches, filters by artist, album, genre or ID, and paged requests retain the existing shape.

`GET /api/library?lite=1` returns `results` with `id`, `title`, `channel`, `library_album`, `genre`, `duration`, `saved`, `added_at`, `download_size`, `playback_version` and `playback_gain_db`. When available it also includes `listening_version`, `preparing`, `bpm`, `key`, `key_name`, `loudness_lufs` and `true_peak_db`.

| Omitted field | Client rule |
| --- | --- |
| `url` | For a saved YouTube ID, use `https://www.youtube.com/watch?v=<id>` when the field is absent. Any other stored URL is sent as-is, including the empty URL for local audio. |
| `download_url` | Use `/api/library/<id>/download` for direct downloads. For playback, including a preparing track, request `stream=1` from playback-info and use its signed `stream_url`. |
| `playback_info_url` | Use `/api/library/<id>/playback-info`. |
| `download_sha256`, `download_extension` | Use playback-info for the selected quality before transferring, resuming, or verifying a cached file. Use `quality=max` for the library edition. |
| `original_duration`, `source_start`, `source_end`, `over_peak` | Read these from playback-info on demand. Use `quality=max` for the library edition or the full row from `/api/library?id=<id>` if playback-info is pending. |
| `lufs`, `true_peak` | Read `loudness_lufs` and `true_peak_db`. An absent value means the measurement is unavailable. |

`GET /api/playlists?lite=1` returns `playlists` with the existing playlist metadata and compact `tracks`. Each track has zero-based `position` and includes `source_id`, `state`, `spotify_uri`, `added_at` and `added_by` when available. Join `source_id` to library `id` and use the playlist `state` to show preparation status. Tracks without a library match include their available `title`, `artist`, `album` and `duration` for display. A matched track can include a playlist album that differs from the library album. Matching candidates and preparation details remain available through the existing playlist endpoints.

## 15. Quick play rework (after 2.2.0)

Owner's findings, 1 Dec 2026, from the screens against the agreed concept:
- The screen does not show the artist the way the concept picture did.
- Adding an artist (for example Sisi) does not change the songs: "10666 songs match" stays the same and the first songs belong to other artists. The toggle "Artists outside my picks" was on, which lets every artist through, so a pick narrows nothing. Picks must narrow the result unless the owner widens it, and the count must change with each choice.
- The screen has no visual weight: a stack of plain panels. Needs a designed pass (Meshy concepts first) with the artist as the lead element.

## 15b. Quick play touch-ups after the first real use (owner, 1 Dec 2026)

Seen on the PC with the new screen (hip-hop picks: 50 Cent, Travis Scott, The Game, Mike Shinoda, plus one Hungarian song, "Készülj Fel A Hangulatra" by Bélga):
- **Language:** the queue mixes languages. Add a language lock beside the style lock: the languages of the picked artists (English here) decide what filler may enter; a Hungarian song enters only when a Hungarian artist is picked or the owner widens the language in More filters. The server already knows artist languages (`song_facts.artist_languages`).
- **First state:** every artist starts selected. Start with the few the listener plays most (about 3 to 5) and show the rest as left out, so the queue is narrow from the first press of Play.
- **Visual touch-ups:** to be listed from a pass at 1280, 1920 and phone widths against `docs/concepts/quick-play/final-desktop-v3.png`: the small avatar glyphs on the dock tiles, the clipped count at the right end of the dock, spacing between the dock tiles and the Play button.

## 16. Leaderboard: what is stored (audit, 1 Dec 2026)

The leaderboard needs Today, Weekly, Monthly and All time for four categories. What the server already keeps per profile:

| Category | Stored now | Periods | Gaps |
| --- | --- | --- | --- |
| Music | Listening seconds per day (`ListeningStats`); plays, completes, skips, early skips and last played per song, artist and genre; hours of day and weekdays (`ListeningHistory.summary`). | Today, week, month and all time from the daily seconds. Song, artist and genre rankings need events, which are kept for 12 months. | Rankings per period are not computed yet (the summary covers the whole retention window). All time for rankings means the last 12 months. |
| Wordle | Per profile: played, won, win percent, current and best streak, guess distribution, average guesses, hard-mode results, fastest win, slowest guess, favourite guesses, round wins; family streak and rounds (`/api/wordle/stats`). | Any period, from the per-day results. | A period filter on `/api/wordle/stats`. Today's boards stay hidden until everyone has finished. |
| Movies | Watch seconds per day per profile (`add_watch`). | Today, week, month, all time. | Titles watched, episodes and favourite genres are not stored on our server (Jellyfin has them per user). Without a Jellyfin read, the Movies rows can show hours watched only. |
| Records | Six records: busiest family day, longest family streak, first recorded day, biggest solo day, top listener this week, longest listening streak. | All time, with the current holder. | Wordle and movie records (fastest win, best streak, longest film night) do not exist yet. |

Open decisions for the owner: Wordle ranking (win rate, streak or points) and whether the Records podium counts all records held or only those set in the chosen period.

## Open decisions for the owner

- Reaction set beyond text bubbles (none planned for the first version).
- Whether rating films appears in the end screen when watching alone.
- Wordle results layout details beyond concept A.

## Test debt before 2.2.0

- `music_popup_unification` fails at the Playlists navigation step after the settings audit (the test expects the Music tabs, which moved).
- `home_activity` is flaky under load (the hidden-app request count).
- `movies_hls_path` and `movies_episodes` failed in the overnight runs and have not been looked at.
- `music_quick_play` (new Quick play screen): the TV-width profile (2000 px) times out waiting for the 'June Echo' suggestion after typing into the add-artist pill. The screen shows the suggestion at 2000 px in a manual probe, so the likely cause is test timing; the 1280 px profile passes. Phone and Mac profiles were not reached because the test stops at the first failure.
