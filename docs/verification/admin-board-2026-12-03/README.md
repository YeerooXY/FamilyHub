# Admin transfers board, 3 Dec 2026

The torrent screen is one screen that does not scroll: four stat tiles (Downloading, Seeding, Still to upload, Share ratio), a Downloads list and a Seeding list. Each list draws the rows that fit and a counted "View all" button opens the rest. History, Upgrades and Performance open in dialogs that return focus to their button. A lost connection overlays the board and does not move it.

References (UI catalogue, run twice): Gentler Streak and pillowtalk for the tile style, Google One and WhatsApp for storage bars, Revolut and Spotify for the status strip.

Checked with `node tests/admin_page.cjs .local/admin-board`: Windows Chromium at 1280 and 2000, Chromium tablet at 768, Pixel 7 Chromium at 360, Mac WebKit at 1280 and iPhone 13 WebKit. All six are emulated; macOS and iOS font rendering and real-device touch are not verified. Each profile asserts no page scroll, no horizontal overflow, an unchanged tile position during an outage, and focus returning to the opener after each dialog.

Not covered: viewports shorter than 520 px fall back to a scrolling page by design, and the sign-in screen is unchanged.
