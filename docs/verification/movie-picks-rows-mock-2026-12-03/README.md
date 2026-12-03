# Three recommended releases as rows, mock, 3 Dec 2026

Mock only: `design/movie-picks-rows/index.html` (one file, no app code changed). Open it in a browser. Add `#sheet` to the address to open the confirm sheet, `#second` to select the second row.

What it shows:
- Three rows fill the screen below the title. Each row sizes its type from its own height and width, so nothing overflows at any window size.
- Up and Down move the selection between the three rows only (no wrap). Enter, Space, a click or a tap anywhere on a row opens the confirm sheet. Focus returns to the row on close.
- The selected row uses the confirm sheet's glow and its spring (scale 0.92 to 1.017 to 0.996, 450 ms). Both stop for `prefers-reduced-motion`.
- The sheet copies the app's `.movie-download-confirm` colours, border, glow, radius and layout.

Checked, all emulated: Windows Chromium 1280, Mac WebKit 1280 (as Safari), TV 1920x1080, Pixel 7 Chromium (as Android Chrome), iPhone 13 WebKit (as iPhone Safari). Screenshots are in this folder (`*-list.png`, `*-sheet.png`). No horizontal overflow and no clipped row on any profile.

Not checked: real devices, real macOS and iOS font rendering, a TV remote, the screen reader announcement of the selected row.

## In the app (same day)

The rows are built into the release list: `clients/FamilyHub.App/wwwroot/movie-picks-rows.css` (imported by `movies.css`), plus `data-recommending`, `--picks` and `data-rank` set in `movie-releases-filters.js`. They apply only while the list shows the recommendations; "Show all releases" returns to the normal rows.

- `tests/movies_releases.cjs` (eight profiles) now also checks the rows mode and that the centre of every visible recommended row reaches its download button.
- `app-*.png` show the real list at Windows Chromium 1280 and 2000, Pixel 7 and iPhone 13 (WebKit). The test data has one recommended release, so these shots clone it twice to show three rows; the clones carry the same sound and size text.
- Up and Down use the list's existing arrow handler, which skips hidden rows, so they move between the three.
- `movies_downloads.cjs` still passes. Not checked: a TV remote, real devices, screen reader announcements.

## Slot colours and glow

Best quality is red (the movie accent), best middle ground yellow, budget green. The rank circle and label take the slot colour, and a soft glow behind each row fades and drifts over 7 seconds, offset per row. The glow animates opacity and transform only, so the compositor handles it without repainting. It stops for `prefers-reduced-motion` and the effects-off setting (shown at half strength, still tinted). `app-colours-chromium-1280.png` was captured with motion on (the test fixture normally forces reduced motion); the computed animation was running on all three rows with different opacities. CPU use was not measured.
