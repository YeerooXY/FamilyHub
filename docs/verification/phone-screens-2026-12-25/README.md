# Phone screens: reconnecting, the home screen and film pages, 25 December 2026

Reported by the owner from the phone on 25 December 2026. All profiles are emulated: Windows Chromium, Mac WebKit, Android Chromium 320, 360 and 412 px, iPhone 13 and a phone on its side, in English and Hungarian. The film titles, people and texts in the test are invented.

## What changed

- Reconnecting: the line used to stand above the screen and push it down, so many screens scrolled. It now has a place of its own: in the bottom row on screens without the player, on the player elsewhere. Every screen keeps its size. Fitness leaves the line out while an exercise is chosen or done, because that screen fills the window.
- Home: each app is an icon with its name, four in a row on wide windows and three on phones. The icons were made with Meshy. The size comes from the room that is there, so nothing scrolls and nothing lies under the bottom bar.
- Film and series pages: the picture, the poster, the facts and the ratings stand beside each other at the top, the buttons share the full width, and the rows run to both edges.

## Checked

- `node tests/server_strip.cjs`: every screen before, during and after reconnecting, on six window types in English and five in Hungarian. Nothing moves, nothing scrolls that did not before, and the line covers no control.
- `node tests/hub_visual.cjs` on 11 window types in both languages; `node tests/movies_phone.cjs` on five in English and two in Hungarian; the 35 film tests.
- Also run: `error_screen`, `render_light`, `outage_states`, `music_notices`, `leaderboard`, `games_hub_phone`, `daily_wordle`, `daily_wordle_phone`, `better_quality`, `music_rapid_navigation`, `app_switcher`, `app_switcher_navigation`, `home_activity`, `settings_shell`, `music_popup_unification`.

## Found and repaired while checking

- "Can't reach your server" was hidden behind the phone's bottom bar.
- The last names on a film page lay under the bottom bar.
- Without a connection, a dimmed Save button appeared on every album on Music's home on PC and Mac.

## Open

Real phones, a real Mac and screen-reader speech.
