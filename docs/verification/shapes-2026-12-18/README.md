# Shapes, 18 December 2026

Changes: one daily board for the whole family (the generator no longer draws randoms inside LINQ sorts), barriers on some boards,
steady turning and flipping (every piece keeps a fixed square slot; turns pivot on the held square), visible R / F / Del hints on
PC, R and F while dragging, and after solving the order of the shapes for you and each family member with Previous and Next shape.
Once solved, the result takes the tray's place and the step buttons take the tools' row, so the board keeps its place and size.

Checked with `tests/shapes.cjs` on Windows Chromium 1280 × 800, Mac WebKit 1280 × 800, Android Chromium (Pixel 7) and iPhone
WebKit (iPhone 13, 390 × 664), dark theme, reduced motion on Mac and iPhone. The test asserts square cells, a tray that shows every
piece without scrolling, unmoved tray pieces on turn, flip and place, the board box unchanged when solved (within 1 px), a result
that is not cut off, focus on the step buttons and the result title, and no sideways scroll.

Found and fixed during the run: on iPhone 13 the solved board shrank from 242 to 221 px because the result needed more height than
the tray; a short phone now hides the best-time line (Statistics shows it) and tightens the result instead.

Emulated only: macOS and iOS font rendering, real touch drags on a phone. Screenshots: the `*-N-*.png` files in this folder.
