# Sudoku: Clear board, 23 December 2026

The fourth tool under the board takes away every number and note the player wrote. One Undo brings everything back. The
clock and the counts go on. The button is off while the board holds only its given numbers.

`node tests/sudoku_games.cjs` passes on Windows Chromium and Mac WebKit at 1280 × 800, Pixel 7 and iPhone 13. All four are
emulated with Playwright. Real phones and a real Mac remain.

- The four tools stay in one row, at least 44 px high, with their labels inside them and no overlap.
- Clearing keeps the size of the board. A second press on the empty board changes nothing.
- Undo restores the same numbers and notes, and the button works again.
- The Hungarian labels fit: 510 of 520 px on PC and Mac, four equal columns at 360 and 390 px.

Screenshots of Windows, Android, iPhone and Hungarian at 360 px stay on this PC: `clear-board.png`.
