# Topple: new look and the fewest moves, 25 December 2026

Asked for by the owner on 25 December 2026. All profiles are emulated: Windows Chromium 1280 x 720, Mac WebKit 1280 x 800, Pixel 7 and iPhone 13, in English and Hungarian, plus 2000 px and a phone on its side (750 x 342).

## What changed

- Tiles have rounded, lit edges and sides that fade down. The hole is deep and glows, weak tiles are cracked, the switch is round. The block has rounded edges and a soft shadow, and the floor lights up and gives off dust where it lands. The pictures in the rules match.
- A solved board in the fewest moves: the way taken turns gold tile by tile, the block turns gold, leaps out, flips and lands in the hole, a ring of light runs over the floor and paper flies. The title and both numbers are gold and stay so when the board is opened again. Watching a way that is as short ends the same.
- Any other solution ends with the block sinking into the hole, a ring and a wave through the floor.

## Checked

- `node tests/topple.cjs` on all four profiles, and in Hungarian on Windows and Pixel 7. New in it: gold for the fewest moves and none for one move more, the board's box stays where it was, the paper lets every press through and is gone at the end, the result fits on a phone on its side, the board is gold after a restart.
- With reduced motion, or with effects off, the gold shows at once and no paper falls.
- Frame times on this PC, new against old: iPhone engine 72 ms and 64 ms, Mac engine 49 ms and 38 ms (both drawn in software here), Chromium slowed down six times 17 ms.
- Light and dark theme.

## Found and repaired while checking

- The gold title was invisible while it had the focus, because the shared focus rule won.
- The longer result pushed the board and the button off a phone on its side.
- "Play a new puzzle" turned grey under the pointer in Sudoku, Shapes and Topple, because the app's own hover fill covered its green.

## Open

Real phones, a real Mac and screen-reader speech.
