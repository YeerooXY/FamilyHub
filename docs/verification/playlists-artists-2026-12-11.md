# Playlist editor, artist page and online playlists, 11 Dec 2026

Checked with `tests/playlist_editor.cjs`, `tests/artist_page.cjs`, `tests/online_playlists.cjs` and `tests/music_search_matches.cjs`.

| Profile | Engine | Result |
| --- | --- | --- |
| Windows desktop, 1440x810 | Chromium | Pass, screenshots inspected |
| Mac Safari, 1280x720 | WebKit (emulated) | Pass, screenshots inspected |
| Android Chrome, 390x760 | Chromium (emulated) | Pass, screenshots inspected |
| iPhone Safari, 390x760 | WebKit (emulated) | Pass, screenshots inspected |

Each run checks keyboard focus, page overflow and the closing of menus and dialogs. Screenshots are kept in `.local/pe-shots`.

Remaining real-device checks: font rendering on macOS and iOS, and playing an unsaved song from an online playlist on a phone.
