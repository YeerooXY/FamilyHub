# New puzzle window, Topple's ending, falls and the workout wave, 25 December 2026

Asked for by the owner on 25 December 2026, who chose draft B for the window ("buttons for the past stuff could make it without scroll"). All profiles are emulated: Windows Chromium 1280 x 800, Mac WebKit 1280 x 800, Pixel 7 and iPhone 13, in English and Hungarian.

## What changed

- **New puzzle in Topple, Shapes and Sudoku** is one shared window (`PuzzleChooser.razor`). Today's three boards are rows with a small picture of the real board as it stands; a board solved in the fewest moves is gold. Free play is one row. Earlier boards (Topple, Shapes) and puzzles to continue (Sudoku) wait behind a button on a second page. On a phone it is a sheet from the bottom that closes with a pull down.
- **Topple's end screen** shows the result once, above the board, in place of the counts. Below the board are only the solutions as pictures and one or two buttons.
- **Topple's ending** without the fewest moves: the block drops into the hole and stands there, and the blow throws the tiles up from the hole outwards.
- **A weak tile breaks** into four pieces and the block falls through. The block is put back and the pieces come together again.
- **Falls**: a block half over an edge tips over that edge into the gap, hidden by the nearer tiles; with nothing under it, it goes straight down.
- **"Better than planned!" in a workout**: the wave knocks back the plates, numbers, buttons and the player bar as it reaches them.

## Checked

- `node tests/topple.cjs` on all four profiles and in Hungarian. New in it: the weak tile is whole again after a break, a fall over each outer edge followed by another move, the result shown once, the names of the solvers uncut on a phone on its side (750 x 342 and 750 x 312), the window without scrolling, Escape and Back through its two pages, the pull that closes the sheet and a short pull that does not.
- `node tests/shapes.cjs`, `sudoku_games.cjs`, `game_share.cjs`, `hard_boards.cjs`, `word_families.cjs` and the fitness, workout and Wordle tests.
- The window with 12 solved days and a sent puzzle at 360 x 640, 390 x 664 and 750 x 342 (Hungarian), and at 2000 x 1100. Nothing is cut and the first page never scrolls. On a phone on its side the list of ten earlier days scrolls.
- Every effect was recorded in slow motion and looked at. With reduced motion or effects off the end state shows at once.

## Found and repaired while checking

- A block that came down half beside the board stopped the drawing with an error, and the board froze.
- On a phone on its side the names under the pictures were cut.
- "0:00 so far" stood under a board that had only been opened.
- Sudoku's checkpoint test read the expected labels before the second checkpoint was set, which failed on days when that number is not a repeat.

## Open

Real phones, a real Mac and screen-reader speech.
