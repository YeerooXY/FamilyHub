# Shapes: Hint and the number of solutions, 25 December 2026

Asked for by the owner on 25 December 2026. All profiles are emulated: Windows Chromium 1280 x 720, Mac WebKit 1280 x 800, Pixel 7 and iPhone 13, in English and Hungarian, plus 320, 360, 390, 412, 900 and 2000 px and a phone on its side (667 x 375, 750 x 342, 844 x 390).

## What it does

- The row under the title says how many solutions the board has. On phones it takes the place of "3 of 7 placed", which the tray shows anyway.
- Hint (or H) shows a place for the picked piece and turns the piece the way it goes in. With nothing picked it picks a piece. The place goes with every piece already down, and of all such places it leaves the most ways to finish.
- A piece that can stay where it is says so. A board that can no longer be filled gets its wrong pieces striped, with a line that says to take them back.
- The result names the hints, for the family too. Boards solved with a hint count for the streak and the number of solved boards; the best and average times leave them out.

## Checked

- `node tests/shapes_hints.cjs`: a tap anywhere in the place shown, a drag into it, H on a tray piece, Enter on the board, asking twice, turning the piece afterwards, another piece picked, a piece that may stay, a piece in the way, hints up to the solution, the result on the server and in the statistics. The screen does not move for a hint, and the five tools stay on one line at every size above.
- `node tests/hard_boards.cjs`: a hint on a hard board is its one solution, dot included. `node tests/shapes.cjs`, `game_share.cjs` and `games_hub_phone.cjs` as before, `topple.cjs` on Windows and iPhone.
- Core checks: on 90 boards, following the hints from an empty board and from a carelessly filled one always solves it; the named pieces are enough to go on; hints on a board with more solutions than are counted. Counts were compared with a second, separately written counter on the board of 25 December (20 solutions).
- Counting took less than 0.4 seconds on a PC on every one of 12,000 easy and medium boards and 300 hard ones, beside the game. A hint takes 6 ms on the board with the most solutions (5,504).
- Light and dark theme, and reduced motion.

## Found and repaired while checking

- On the device itself a time with hints still counted as a best time until the next start.
- "Clear board" had no room beside the fifth tool in Hungarian. It is now "Clear all", as in Sudoku.
- On a phone on its side the fifth tool went to a second line.
- At 320 px the Hungarian title pushed the theme button off the screen.

## Open

Real phones, a real Mac and screen-reader speech. The time counting takes on a slow phone was not measured.
