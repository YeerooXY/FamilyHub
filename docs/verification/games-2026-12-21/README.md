# Games screen, layout B and game pictures (21 Dec 2026)

Owner's choice: layout B ("today first"), Wordle as one large card and the other games (Sudoku, Word Families, Shapes and the
new Topple) as rows. Owner's note: most card pictures did not look like their game, so each picture is now a small copy of the
game's own screen (GameArt.razor, games-art.css), compared with screenshots of each game in the test host.

Checked in emulated browsers (Playwright; no real devices): Windows Chromium 1280 x 720 and 1280 x 800, a 1920 x 1080 window,
Mac WebKit 1280 x 800, iPhone WebKit 390 x 664, Android Chromium 412 x 760 and a phone on its side (844 x 390). On each,
`tests/games_hub_phone.cjs` asserts no scroll in the page or the Games screen, row names starting on one line, every picture
inside its card, and the Sudoku picture as a 9 by 9 board.

Also fixed: the global `button:hover` fill turned the hovered card grey (the Wordle card in the first capture).

Still to check on real devices: font rendering of the small digits and words in the pictures on iPhone and Mac.

Screenshots: `pc-games.png`, `mac-games.png`, `tv-games.png`, `phone-games.png`, `android-games.png`, `landscape-games.png`,
and the first screen's Games card in `pc-hub.png` and `phone-hub.png`.
