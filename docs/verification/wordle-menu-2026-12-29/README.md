# Wordle: Share and New puzzle in the menu (29 Dec 2026)

The owner asked for a clear game area, so both buttons under the board moved into the menu at the top left. The line that said whose puzzle it is went too; a puzzle that waits for today's shows as a short message over the board. The empty row keeps its height, so the board and the keyboard never move.

Checked on simulated Windows, Mac, Android and iPhone screens, 360 x 640, a phone on its side, both themes, English and Hungarian: nothing under the board during free play, the keyboard keeps its place, both windows open from the menu by keyboard and give the focus back to the menu button, every row is at least 44 px, and the fullest menu (ten rows) fits without scrolling. Tests: `game_share`, `daily_wordle`, `daily_wordle_phone`, `game_sounds` and the other Wordle tests. Not checked on real phones.

## The family word in the menu too (30 Dec 2026)

"Start with the family word" stood right above the keys, and a slip pressed it and used up a guess (owner). It is the first choice in the menu now, only before the first guess. The row over the keys stays empty while a word is typed, and nothing else moves. After the choice the menu closes, then the word types itself.

Found on the way, also in 3.23.0: on phones up to 400 px wide a suggested word beside a row ran into the next row's badge. It is left out there, as on short windows; a tap on the badge names the word. Tests: `daily_wordle`, `daily_wordle_phone`, `wordle_freeplay`, and `wordle_badges` with a new tall iPhone. Not checked on real phones.
