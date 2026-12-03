# Three recommended releases as rows, mock, 3 Dec 2026

Mock only: `design/movie-picks-rows/index.html` (one file, no app code changed). Open it in a browser. Add `#sheet` to the address to open the confirm sheet, `#second` to select the second row.

What it shows:
- Three rows fill the screen below the title. Each row sizes its type from its own height and width, so nothing overflows at any window size.
- Up and Down move the selection between the three rows only (no wrap). Enter, Space, a click or a tap anywhere on a row opens the confirm sheet. Focus returns to the row on close.
- The selected row uses the confirm sheet's glow and its spring (scale 0.92 to 1.017 to 0.996, 450 ms). Both stop for `prefers-reduced-motion`.
- The sheet copies the app's `.movie-download-confirm` colours, border, glow, radius and layout.

Checked, all emulated: Windows Chromium 1280, Mac WebKit 1280 (as Safari), TV 1920x1080, Pixel 7 Chromium (as Android Chrome), iPhone 13 WebKit (as iPhone Safari). Screenshots are in this folder (`*-list.png`, `*-sheet.png`). No horizontal overflow and no clipped row on any profile.

Not checked: real devices, real macOS and iOS font rendering, a TV remote, the screen reader announcement of the selected row.
