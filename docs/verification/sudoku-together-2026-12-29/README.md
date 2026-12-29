# Sudoku together, 29 December 2026

Up to four people fill one board. Every number colours its square in the colour of whoever wrote it, and the finished board keeps the mosaic in a frame of gold.

Checked with `tests/sudoku_together.cjs`, where two people play through the server's own code (`tests/support/sudoku_together_server.py`): the invitation, numbers in both directions, undo and checkpoint for the own numbers only, a lost connection, opening the app again in the middle, the ending, four people, and removing a waiting board. Also: no page scroll, buttons of 44 px or more, and the focus after each step.

- Profiles: Windows and 2000 px wide (Chromium), Mac and iPhone (WebKit), Android, 360 px, a phone on its side, reduced motion
- Hungarian at 360 px and on the iPhone profile; dark and light theme
- `SudokuTogetherChecks` in the client checks and `tests/test_sudoku_together.py` for the server

All profiles are simulated. Open: two real phones on the home network and away from it.

Pictures: `phones.jpg`, `desktop.jpg`, `sideways.jpg`.
