# Movies title search, 5 December 2026

Typed search uses the TMDB Titles shelf and the In your library shelf. The search status clears when both lookups settle. Search for releases opens the fallback from the empty state. A matched film or series with release access prefetches its exact TMDB identity and loads releases below the title details. Library films keep Play.

The updated fixtures assert that typing and submitting make no release, web, Videa or download lookup calls. They check automatic film and series release loading, torrent priority, Videa and YouTube fallback, recommendations and the full release list, request and retry states, initial heading focus, and focus returning to the opening card on Back. The title count and release count use separate status regions. Release loading reuses the compact spinner with a static reduced-motion state.

Source inspection confirmed the lookup entry points, permission guards, shared release renderer and focus path. The syntax check and `movies_search_bar.cjs`, `movies_web.cjs`, `movies_releases.cjs`, and `movies_typing.cjs` are pending Paddock execution under this worker’s read-and-patch shell instructions.

The search-bar fixture is configured to check overflow and capture the search, film header and release rows with Windows Chromium at 1280 px, desktop WebKit at 1280 px, Pixel 7 Chromium emulation and iPhone 13 WebKit emulation. The 1920 and 2000 px Chromium profiles also check overflow. Existing images in this folder predate this change. Screenshot inspection, real-device Safari and Chrome, native WebViews, screen-reader speech, and live release-cache behavior remain open.

The coverage ledger’s layout, visual, motion, keyboard and focus, accessibility, and state entries remain pending for matching titles, library results, film and series pages, and the release panel. Its wording entries predate this change.
