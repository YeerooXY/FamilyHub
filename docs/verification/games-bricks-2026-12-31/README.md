# Games site: Bricks Away, and the heroes update

31 December 2026. An own remake of the kind of game that Blosics 2 was: own name, levels, art, sounds and code.

| Check | Result |
| --- | --- |
| `node tests/games_bricks.cjs levels` | 18 levels stand still, both circles are free, stored solutions reach goal and challenge |
| `alone chromium`, `alone webkit` | Pull, cancel, keys, all eight balls, focus after every window: passed |
| `pair` | Chromium and WebKit compute the same game, together and against each other, also after a reload |
| `format` | 400 random levels come back the same from their text; damaged ones are refused or stay playable; 200 blocks come to rest |
| `editor chromium`, `editor webkit` | Put, move, size, rotate, copy, float, undo, zoom, faults, goal, try, share, keep, play in a room, delete: passed |
| `looks` | 360, 1280, 1440 and 2000 px, Pixel 7, iPhone 14 upright and sideways, English and Hungarian: clean |
| Heroes | `three_heroes_maps`, `games_site_looks` narrow, wide and mac: passed after the new one-screen maps |

All phones and the Mac were emulated. Remaining: real phones, a real Mac, a screen reader, and a person listening to the sounds and the music loop.
