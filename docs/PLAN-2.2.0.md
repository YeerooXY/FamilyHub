# FamilyHub 2.2.0 plan

Decisions come from [ROADMAP.md](ROADMAP.md). Concept images are in `.local/2.2.0-concepts/`. Each item lists what exists, what is left and what blocks it. Order follows dependencies; difficulty is 1 (small) to 5 (large).

## 1. Watch together (difficulty 5)

Exists: the server. `music_web/watch_together.py` holds private in-memory rooms (create, invite, join, leave, state with a revision cursor, per-person break state, chat, credits flag, end) and `tests/test_watch_together.py` covers it. It ships on the server with 2.1.1 and nothing calls it yet.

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

## Open decisions for the owner

- Reaction set beyond text bubbles (none planned for the first version).
- Whether rating films appears in the end screen when watching alone.
- Wordle results layout details beyond concept A.

## Test debt before 2.2.0

- `music_popup_unification` fails at the Playlists navigation step after the settings audit (the test expects the Music tabs, which moved).
- `home_activity` is flaky under load (the hidden-app request count).
- `movies_hls_path` and `movies_episodes` failed in the overnight runs and have not been looked at.
