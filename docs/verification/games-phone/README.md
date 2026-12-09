# Phone game navigation verification

Wordle and Sudoku put Home and Profile above the board. Wordle's family boards occupy the space between them, alongside any available update. The keyboard and number pad use the space down to the bottom safe area.

| Profile | Wordle | Sudoku |
| --- | --- | --- |
| Android Chromium, 390 × 760 | [Wordle](wordle-android-390x760.png) | [Sudoku](sudoku-android-390x760.png) |
| Android Chromium, 412 × 915 | [Wordle](wordle-android-412x915.png) | [Sudoku](sudoku-android-412x915.png) |
| iPhone WebKit, 390 × 760 | [Wordle](wordle-iphone-390x760.png) | [Sudoku](sudoku-iphone-390x760.png) |
| iPhone WebKit, 412 × 915 | [Wordle](wordle-iphone-412x915.png) | [Sudoku](sudoku-iphone-412x915.png) |
| Windows Chromium, 1280 × 720 | [Wordle](wordle-windows-1280x720.png) | [Sudoku](sudoku-windows-1280x720.png) |
| Desktop Safari profile, WebKit on Windows, 1280 × 720 | [Wordle](wordle-mac-webkit-1280x720.png) | [Sudoku](sudoku-mac-webkit-1280x720.png) |

The phone checks covered the two viewport sizes, board and key bounds, profile menu placement and focus restoration, and the Home button's route back to the Hub. The Android capture at 412 × 915 also shows both family boards with an update available. [Wordle family boards](wordle-android-412x915-family.png).

Phone dimensions and touch are emulated. Physical devices, Safari font rendering and screen-reader speech remain open.

To capture the game profiles again, set `GAMES_PHONE_CAPTURE` to this folder and run `node .local/full-run/run.cjs daily_wordle_phone`.
