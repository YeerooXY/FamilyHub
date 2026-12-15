# Shared tooltip at the window edge, 15 December 2026

The shared hover tooltip (`app.js`) clamped its position to `innerWidth`, which includes a classic page scrollbar. On a release row's Download button it ran 9 px under the scrollbar and cut off "profile.". It now clamps to `document.documentElement.clientWidth`.

Run `node docs/verification/tooltip-edge-2026-12-15/tooltip-edge.cjs <checkout> <output-folder>`. It hovers a button at the right edge of a 1280 x 720 page with a forced scrollbar and runs the tooltip code from HEAD and from the working copy.

| Engine | Scrollbar | Before: tooltip right / visible width | After |
| --- | --- | --- | --- |
| Chromium (Windows desktop profile, scrollbars shown) | 15 px | 1274 / 1265, clipped | 1259 / 1265 |
| WebKit (Mac Safari engine) | overlay, 0 px | 1274 / 1280 | 1274 / 1280 |

Android Chrome and iPhone Safari show no hover tooltip: touch input skips it. Both checks were emulated; real macOS and iOS rendering was not checked. `tests/music_stats_focus.cjs` and `tests/music_playlist_metadata.cjs` pass.
