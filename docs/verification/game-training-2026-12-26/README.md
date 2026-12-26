# Game training and game sounds, 26 December 2026

- `node tests/game_training.cjs`: 14 runs pass (seven sizes, English and Hungarian). Every one of the 120 boards was solved at least once with keys, taps or Show me. What was learned is still there after a reload.
- `node tests/sudoku_games.cjs`, `topple.cjs`, `shapes.cjs`, `shapes_hints.cjs`: pass on the four default profiles. The first and the last were unreliable before this change as well: the test host kept closed pages running, and they wrote over the shared saved games. It now ends them at once.
- Core tests: 65,943 checks pass. Server tests for the training and Topple pass.
- Sounds: the right recording starts for writing, a note, erasing, Undo and Topple's moves in Chromium, and none with the switch off. The WebKit build for Windows has no sound, so iPhone and Mac were not checked. None of the recordings has been judged by ear.
- Shapes in Chromium: every action started its own recording (pick up, turn, flip, hint, take back, a drag beside the board, a piece that does not fit, Clear all, solved).

All devices were emulated. Real phones and a real Mac remain.
