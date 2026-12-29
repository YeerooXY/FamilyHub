# Wordle: Share and New puzzle in the menu (29 Dec 2026)

The owner asked for a clear game area, so both buttons under the board moved into the menu at the top left. The line that said whose puzzle it is went too; a puzzle that waits for today's shows as a short message over the board. The empty row keeps its height, so the board and the keyboard never move.

Checked on simulated Windows, Mac, Android and iPhone screens, 360 x 640, a phone on its side, both themes, English and Hungarian: nothing under the board during free play, the keyboard keeps its place, both windows open from the menu by keyboard and give the focus back to the menu button, every row is at least 44 px, and the fullest menu (ten rows) fits without scrolling. Tests: `game_share`, `daily_wordle`, `daily_wordle_phone`, `game_sounds` and the other Wordle tests. Not checked on real phones.
