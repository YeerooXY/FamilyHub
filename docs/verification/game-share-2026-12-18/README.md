# Shared puzzles, Wordle word page and header, shuffle after crossfades (18 December 2026)

`tests/game_share.cjs` runs against the app shell fixture on Windows Chromium and Mac WebKit at 1280 × 800, and on Pixel 7 (Android Chromium) and iPhone 13 (iPhone WebKit). The phone and Mac profiles are emulated browser engines, not devices.

## What the run checks

- Sudoku: no Share on today's puzzle. A move makes today's puzzle half done, so a link from June waits: the context row shows "June's puzzle is next" and the status line says it opens when today's is finished. A random board shows Share as a chip the same height as the other chips. Share copies `Try this Sudoku puzzle: <server>/api/play/sudoku/<code>`, the code reads back as the board and the sender, the chip shows Copied, and focus stays on it.
- Shapes: a link that arrives on another screen opens Shapes and starts June's board, since today's board is untouched. The chips read June's puzzle and the level.
- Word Families: one wrong guess, then a link waits. Solving today's puzzle swaps Play another puzzle for "Play June's puzzle", which deals June's board and puts focus on the first word.
- Wordle: a shared word before today's word plays at once with the note "June's puzzle" and the share icon. The keyboard does not move. Finishing it opens the word page with the free-play stats and one button, "Back to today's word"; the finished row has no lasting glow. A guess on today's word makes the next link wait ("June's puzzle is next"), and finishing today's offers "Play June's puzzle". The word page after a free-play word offers "Next word". New words only is a toggle beside Play a random word: it keeps focus, shows a toast, and the next random word is requested with `?new=1`.
- No sideways scroll at any step.

Server: `tests/test_game_links.py` (the public page needs no sign-in, opens `familyhub://play/...`, sends no referrer, is not cached, refuses unknown games and bad codes) and `tests/test_wordle.py` (new words only skips answers anyone in the family guessed, then falls back to the whole list).

Core: `SharedGameChecks` (links for all four games read back, a Wordle link does not show its word, bad and foreign links are refused).

## Shuffle

The listening events on the server showed 15 songs of "the good stuff" played in reverse stored order, and the Krúbi playlist mostly in order with two random picks after skips. A finished crossfade cleared the old song's preparation but left the "next song already chosen" flag set, so shuffle never picked again until a skip. The flag is now cleared when a crossfade finishes. This was not reproduced in a browser test: the fixture has no crossfading audio.

## Still to check on devices

- Opening a link from a chat app on Android, iPhone and Windows (the `familyhub://` scheme, the intent filter and the Windows protocol registration) has not run on real devices.
- macOS and iOS font rendering of the chips and the Wordle header.
