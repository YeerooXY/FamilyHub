# Fitness app redesign, verification record (6 Dec 2026)

Scope: setup flow, home grid, Lift plan, Treadmill programs (new), Past workouts, Results, Records, Settings.

All browser checks are emulated with Playwright, none ran on real devices:
- Windows desktop Chromium 1280 (and 2000 for treadmill and fitness view)
- Mac Safari engine (WebKit, Desktop Safari profile, 850 px)
- Android Chrome (Pixel 7 profile, 390 px)
- iPhone Safari engine (WebKit, iPhone 13 profile, 390 px)

Passing: `tests/fitness_app.cjs` (4 profiles), `tests/treadmill_view.cjs` (5), `tests/fitness_view.cjs` (5), `tests/workout_view.cjs` (5), server `test_fitness*.py`, Core checks (1281).
Screenshots in this folder. Not verified: real macOS and iOS font rendering, physical treadmill, real-device touch.
Known: `tests/localization.cjs` still lists Quick play, Movies and ServerStats keys that were missing before this work; all Fitness keys now have English and Hungarian entries.
Concept art (Meshy, text-free) is in `../fitness-concepts-2026-12-06`.
