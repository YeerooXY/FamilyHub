# Word Families: comparison with your own games and a direct new game, 18 December 2026

Changes: a finished game shows a card for time and one for mistakes, each with the value, "Beats N% of your solves / games" and a
small bar chart of your own games with this game's bar lit (bars drawn in HTML, each bar names its range and count on hover, the
chart has one spoken summary). It sits beside the board at 900 px and wider, under it on phones, and short landscape phones
(height up to 465 px) leave it out. With today's puzzle finished, New puzzle and Play another puzzle start a random puzzle without
the choice dialog: the finished groups and cards lift away, the sixteen words deal in one after another, and focus goes to the
first word. Reduced motion and effects off skip the motion.

Checked with `tests/word_families.cjs` on Windows Chromium 1280 × 800, Mac WebKit 1280 × 800, Android Chromium (Pixel 7, also
568 × 320 and 844 × 390) and iPhone WebKit (iPhone 13, also 568 × 320 and 844 × 390). The test asserts that the comparison does not
overlap the board, header or result and stays inside the window, two lit bars, the leave and deal animations (none under reduced
motion), no dialog when today's puzzle is finished, the dialog again after midnight, and focus on the first word. The numbers
(share beaten, averages, bars, a first game, a lost game) are covered by the core checks in `WordFamiliesChecks.cs`.

`probe-phone-history.png` and `probe-wide-history.png` show the cards with ten earlier games.

Emulated only: macOS and iOS font rendering. Not reviewed on screen: Hungarian text in the cards (the catalogue has every string).
