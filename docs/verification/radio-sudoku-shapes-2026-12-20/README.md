# Endless radio, Sudoku's Continue list and silent Shapes, 20 December 2026

Changes: a radio keeps asking for similar songs, also after a restart or a move to another device. Sudoku's New puzzle window lists
unfinished puzzles under Continue. Shapes shows no status messages; screen readers still hear them. Arrow keys on the Shapes board
move focus in the page itself, because quick presses were lost on the way to .NET.

Checked in emulated profiles: Windows Chromium and Mac WebKit at 1280 px, Android Chromium (Pixel 7) and iPhone WebKit (iPhone 13).

- `tests/sudoku_games.cjs` and `tests/shapes.cjs` passed on all four profiles.
- `tests/music_native_similar.cjs` passed, including a radio that goes on past its first songs.
- `tests/music_device_handoff.cjs` and `tests/music_popup_unification.cjs` passed.
- Client core and player checks passed in Release.
- Continue with 11 puzzles at 390 × 664, 750 × 342 and 1280 × 720 in WebKit: the window scrolls, the last puzzle is reachable and
  there is no sideways scroll (`twelve-*.png`).

Remaining: real phones, a real Mac, hours of radio playback on a real device, and the Hungarian text on screen.
