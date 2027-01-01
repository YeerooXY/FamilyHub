# Found on the way, not changed (31 Dec 2026)

Small faults of version 3.23.1 that turned up while the features at the top of the [roadmap](../ROADMAP.md) were built. None of them comes from those features, and nobody has decided on them yet.

## Worth a look first

- The nightly backup copies the files named in `STATE_NAMES` in `music_web/state.py`. Four things that people made themselves are not among them: the profile pictures (`.profile-artwork`) and the covers of playlists (`.playlist-artwork`), both in the workspace, the albums marked as complete (`.complete-albums.json`) and the films asked for from collections (`.movie-collection-requests.sqlite3`). After a broken disk they would be gone, unless something else copies them. The other files that are not named there hold copies from the internet, counters (such as what the AI cost) and requests for better recordings that are still open. Read in the code, not tried.
- Two workouts on one day: the summary counts its minutes from the first set of the day to the last, so a morning and an evening workout make 205 minutes.
- A phone whose Android web view is older than about autumn 2023 draws every shadow made with `color-mix` as a light glow (seen with Chrome 113). Phones that get updates from the Play Store draw them correctly.
- `Microsoft.Extensions.Validation` 10.0.0, which comes along with Blazor, has a known hole of high severity (GHSA-rqwp-67g9-2w53): crafted input keeps a server's processor busy. The app is no server that takes such input, so the danger is small. 10.0.16 fixes it, and the Android build shows a warning until then.
- An unexpected answer to `/api/trakt/status` would end the settings screen. Read in the code, not tried.

## Texts

- English on a Hungarian device: "Daily mix"; "System default" in Connect, although its translation exists; "... queued next." and "queued after ..."; "Replacement queued.", "Song details saved." and "Profile picture saved."; the names of the buttons "Play Daily mix", "Open ... by ..." and "Options for ..." for screen readers; Connect's errors about speakers and Bluetooth; several Trakt messages; the listening together requests; many of the server's messages about listening together.
- The film player has English text in the spoken value of the seek bar, the "2× speed" badge, "Try again." after a failure and the spoken levels of the parental guide.
- Two Sudoku explanations leave out the number in Hungarian ("If one {0} is here, ...").
- The workout summary writes Hungarian dates in the English order ("csütörtök 31 december").

## Layout and controls

- The floating music bar covers "Set done" and the line for reps in reserve on a phone of 412 x 867, and "Finish workout" at 1280 x 720, until it is pulled down.
- On a phone on its side, the workout summary has about 100 px between its title and Finish.
- On a phone of 360 x 640, the film player's "Skip intro" lies 18 px over the touch area of the seek bar.
- "Kapcsolat bontása" takes two lines on the device cards up to 390 px.
- The crossfade slider in Settings and the share slider in Quick play write their value back after each step, the pattern that made the volume jump during fast steps.
- An open player options sheet leaves when another device's bar replaces the idle player bar. This device's volume dragged to zero comes back almost silent after unmuting. Both read in the code, not tried.

## Tests

- These browser tests fail on 3.23.1 too: `fitness_sessions` (expects "1 of 6 exercises done", gets "1 of 4"), `wordle_partial_reveal` (a text now stands twice, once for screen readers), `sudoku_finish` (expects a first time, gets a best time), `wordle_watch` (June's card is hidden on the phone), `game_share` (the Extra hard message is missing in its second browser), `music_recovery`, `music_search_flow`, `music_browser`, `native_library_paging` (finds two film libraries), `phone_notices` (waits for an item on the shopping list), `server_work_visual` (wants a page that exists on one PC only) and the second part of `localization`. `playlist_editor` fails now and then: a song that is dropped right after a quick drag stays where it was.
- `page.waitForFunction(async ...)` ends at once, also when the answer is false. It stands in `daily_wordle`, `daily_wordle_phone`, `home_activity`, `music_quick_play`, `native_version_tracker` and `support/music_popup_fixture`, so those waits wait for nothing.
- `clients/FamilyHub.ServerWork.Tests` no longer builds: it names files that have moved. No workflow runs it.
