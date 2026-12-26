# A game in progress at midnight, and a sound for every action, 27 December 2026

- `node tests/game_midnight.cjs`: passes on Windows Chromium, Mac WebKit, Pixel 7 and iPhone 13. In the four board games a started board stays over midnight and after a restart, shows its date and gives way a day later; an untouched one moves on. Wordle keeps the half guessed word and then offers today's.
- `node tests/game_sounds.cjs` (Chromium): the actions of the five games, training and sharing start their own recording, in order, and none with the switch off. Without a test: taking a piece off and a ring still empty in Shapes, a received puzzle, a brilliant guess in Wordle.
- 19 more game suites pass. `wordle_replay.cjs` typed 40 ms after the board was drawn, before it takes keys (about 90 ms, the same with the released script); it now waits.
- Server: 31 Wordle tests and the history and collection tests pass. Core: 65,995 checks.
- Screenshots of the five games after midnight were looked at on the four profiles, in the dark theme and in English. Hungarian was not rendered; the new button's Hungarian text ("A mai szó") is shorter than the English one.

All devices were emulated. The WebKit build for Windows has no sound, so iPhone and Mac were not checked. Nobody has listened to the recordings yet.
