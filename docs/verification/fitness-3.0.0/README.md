# Fitness 3.0.0 verification (8 December 2026)

Emulated checks only: Windows desktop Chromium 1280, Mac WebKit 850, Android Chrome (Pixel 7, 390) and iPhone WebKit (iPhone 13, 390).
Real devices still to check: a treadmill run on the real treadmill, a heart-rate strap, and the floating music player with real
music on a phone (the test page uses a stand-in player bar).

- `tests/fitness_app.cjs`: setup, home, Lift, Settings, Devices, weigh-in, the Music choice, a workout with the floating
  player hidden and shown, Finish workout and the cool-down (Pause, Skip, Done), on all four profiles. Captures are in this folder.
- `tests/treadmill_view.cjs`: the treadmill builder and the new run screen on five profiles.
- Hungarian: the run screen and the cool-down rendered with `FAMILYHUB_LANGUAGE=hu` (`fitness-wip/hu-tr2-*`, `fitness-wip/hu-st-*`);
  the ring label was shortened to "Szakaszból hátra" so it stays inside the ring.
- Concept sheets for each screen are in `fitness-wip/concept-*-sheet.png`; the final renders of the run screen and the
  cool-down are `fitness-wip/tr-v6-*` and `fitness-wip/st-v3-*`.
- Focus lands on a named control after every action; page width never exceeds the window.
