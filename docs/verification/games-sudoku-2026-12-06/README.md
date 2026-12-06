# Games screen, Sudoku and Wordle fixes, 6 Dec 2026

Emulated with Playwright against the fixture host (`tests/fixtures/music-popup-host`): Windows Chromium 1280x800,
WebKit 1280x800 at 2x (Mac Safari engine), Pixel 7 (Android Chrome), iPhone 13 (iOS Safari engine).
Real macOS/iOS font rendering and physical-device touch are not established by this run and still need a device check.

`node tests/sudoku_games.cjs` (SUDOKU_CAPTURE keeps these screenshots), all four profiles pass:
- Hub shows the Games tile; Games screen has its heading and two tiles, no sideways scroll.
- Sudoku board is square and the board and number pad fit in the window without scrolling (board 448, 448, 391, 328 px).
- A repeated digit is marked and announced; notes 1 5 9 show in a cell; Undo reverts both.
- Keyboard: a digit writes into the focused cell, ArrowRight moves focus.
- Full solve shows "Solved in m:ss" with the best time, and "Play a new puzzle" stays on screen.
- New puzzle dialog: choosing Easy closes it and focuses a grid cell; chips read "New puzzle, Easy".
- Dark theme after the 120 ms fade; no page errors.

`node tests/wordle_free_play_stats.cjs` (screenshots in ../wordle-free-play-2026-12-06), all four profiles pass:
- Board width and the free-play slot move less than 0.5 px while the winning row flips.
- Free-play stats dialog: empty state, then saved results, no sideways scroll.
