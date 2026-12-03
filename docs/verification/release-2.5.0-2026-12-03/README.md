# Release 2.5.0 verification, 3 Dec 2026

Server: 1,182 tests, 9 failing, all 9 known from before this release, 0 new.

Browser checks, all emulated (Windows Chromium, Mac WebKit as Safari, Pixel 7 Chromium as Android Chrome, iPhone 13 WebKit as iPhone Safari):
- `outage_states.cjs`: outage strip and "Back online" flash, four profiles.
- `movies_releases.cjs`: release list, including the server's recommended pick winning over the app's own ranking, eight profiles.
- `movies_downloads.cjs`, `movies_film_page.cjs`, `movies_home_layout.cjs`, `admin_page.cjs`: pass.

Found while verifying: the "Back online" flash also held the admin board's recovered card for 1.8 s and broke its stale-reading check. The flash now applies only inside the app shell (`1ac1d7a`).

Known failing before this release: `movies_series_page.cjs`, `movies_release_layout.cjs`, `home_activity`, `music_popup_unification`, `music_quick_play` at 1920 width.

Not verified:
- The "Because you watched" shelves have no automated test and I have not seen them on screen.
- Real macOS and iOS rendering, and every physical device.
- The covers-offline fix has no automated test.
- No iPhone build in this release (needs the macOS workflow).
