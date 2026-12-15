# Movies home banner edge to edge, 15 December 2026

Owner request: the Movies home banner fills the top of the window and both sides. `movie-home-banner.css` moves the window's and the workspace's insets onto main's side padding while the home shows its banner (or the loading placeholder's banner), so the shelves keep their position and card sizes. The banner reaches into that padding and starts under the top bar. The bar is clear over the artwork and turns solid once the page scrolls (`data-movie-scrolled` on main, set in `movie-hero.js`). The banner's bottom fade now ends on the page's black (`--movie-hero-fade`) instead of the old card grey.

Checked in the real app shell (`tests/fixtures/music-popup-host`, `movies-polish` startup). The host has no banner artwork, so the probes put `/movie-art/movie.jpg` into the banner. Run the host, then `node banner-probe.cjs <checkout> <output> <tag>` (set `SCROLL=1` for the scrolled state and `NATIVE=1` to emulate the Windows title bar), `node loading-probe.cjs <checkout> <output>`, `node keyboard-probe.cjs <checkout>` and `node motion-probe.cjs <checkout>`.

| Profile | Banner box | Shelf top, before and after | Bar at the top / scrolled | Sideways scroll |
| --- | --- | --- | --- | --- |
| Windows Chromium 1280 × 800 | 0,0 to 1280,528 | 544 / 544 | clear / black | none |
| Windows Chromium 1280 × 800, native title bar 48 px | 0,0 to 1280,512 | 528 (banner previously 80 to 512) | clear / black | none |
| Wide Chromium 2560 × 1400 | 0,0 to 2560,852 | 868 | clear / black | none |
| Mac WebKit 1440 × 900 | 0,0 to 1440,582 | 598 | clear / black | none |
| Android Chromium (Pixel 7) | 0,0 to 412,525 | 541 / 541 | search row clear / black | none |
| iPhone WebKit (iPhone 13) | 0,0 to 390,431 | 447 | search row clear / black | none |

- Banner text and shelf titles keep their left edge (59 px at 1280, 87 px at 2560, 62 px on Android).
- The loading placeholder's banner takes the same box as the real banner (0,0 to 1280,528), so the first screen does not jump. With the banner switched off in Customise, a film page or search results open, the framed layout returns. The film page measures as before.
- Keyboard: Tab runs search, banner buttons, the first shelf card (scrolled clear of the bar) and Downloads in Chromium and WebKit.
- The bar's colour fade lasts 0.2 s, and 0 s under reduced motion and with effects off, on desktop and phone (`motion-probe.cjs`).
- `movies_home_layout`, `movies_film_page`, `movies_series_page`, `movies_collections`, `app_switcher_navigation` and `movie_missing_seasons` pass after the change.

All four profiles were emulated (Chromium and WebKit engines with device profiles). Real macOS and iOS font rendering, the iPhone notch area and the Windows caption buttons over bright artwork still need a check on the devices.

## Film page edge

A film page fills the window, so its poster started at the row gap alone (28 px at 1280, 56 px at 2560) while the home's rows also sit inside the window's and the workspace's insets. `movies-cards.css` now gives the catalogue the home's row width while a film page is open (a registered length, `--movie-film-row-width`, so the related row's own size container inherits the same width) and pads the film page's sides by that inset, so the poster, the title block's left edge, "More like this" and its posters line up with the home. The series page keeps its own two-column layout. Measured with `node edge-probe.cjs <checkout> <output> <tag>` (`STARTUP=movies-collections` for a film):

| Profile | Home banner text and shelf titles | Film poster and "More like this", before | After |
| --- | --- | --- | --- |
| Windows Chromium 1280 × 800 | 59 | 28 | 59 |
| Wide Chromium 2560 × 1400 | 87 | 56 | 87 |
| Chromium 1100 × 700 | 55 | 24 | 55 |
| Mac WebKit 1440 × 900 | 62 | 32 | 62 |
| Android Chromium (Pixel 7) | 62 | 43 | 62 |
| iPhone WebKit (iPhone 13) | 60 | 41 | 60 |

No sideways scroll on any profile, and no cut-off sixth poster in the related row (`movies_film_page`). The back arrow keeps its place under the top bar's first icon. All profiles were emulated.

## Download progress on a film's page

A film's page shows its running download wherever it was started: the job this device saved for the same TMDB title, or a running entry in the server's queue with the film's name and year. `movies_download_flow` opens a film from search while a download started elsewhere is at 42% and checks that the page shows 2.1 / 5.0 GB in place of Find.
