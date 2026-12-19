# Games list on phones (19 December 2026)

The phone workspace spanned down over the bottom row, so the last game tile (Shapes) ended 52 px under it and could not be scrolled into view. The Games workspace now sits in the main row only.

`tests/games_hub_phone.cjs` scrolls the list to the end and checks that the Shapes tile ends above the bottom row, is painted on top there, and that the page itself does not scroll, on Pixel 7 at 412 x 760 and iPhone 13 at 390 x 664 (emulated), and on Windows Chromium and Mac WebKit at 1280 x 800. Real-device check: the reporting Android phone.
