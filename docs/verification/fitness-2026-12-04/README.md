# Fitness screen verification, 4 Dec 2026

Test: `FITNESS_CAPTURE=<dir> node tests/fitness_view.cjs` (fake treadmill fixture, exact FTMS bytes asserted).

Emulated profiles (Playwright): Windows Chromium 1280 and 2000, Mac Safari engine (WebKit 850), Android Chrome (Pixel 7, 390), iPhone Safari engine (iPhone 13, 390).
Screenshots: 8 states per profile (find, devices, running, refused, lost, beep test running, beep result, beep history).
Beep test: the browser test runs on a 60x clock; the first profile finishes all 22 gentle levels with the cooldown, the others stop partway. Results save through a fake server. Audio beeps and the screen wake lock are not asserted (no sound or device in the emulated browsers).
Checked: focus after every action and after a lost link, 44 px targets, no page overflow, nothing wider than the card, card capped at 760 px, primary buttons keep their fill after a tap.

Emulated only. Still to check on real hardware:
- real iPhone and real Mac Safari font rendering and focus behaviour
- real Android phone with the YK-ET1801B: Plugin.BLE write of `00`, the `80 00 01` reply, live data decoding, safety key, console-button conflicts
- iOS compile (native-ios.yml on the Mac runner)

Known unrelated failures: tests/hub_visual.cjs (stale, finds 0 tiles) and tests/localization.cjs (QuickPlay, ServerStats, movie-releases keys).
