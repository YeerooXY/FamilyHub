# Movies on phones: arrow, three dots and the row under Play, 1 January 2027

The owner's picture from an Android phone showed the back arrow above the middle of the search field and the three dots of a card beside the middle of their circle.

| Part | Before | Now |
|---|---|---|
| Middle of the arrow and of the search field | 26 and 30 px | 30 and 30 px |
| Three dots from the middle of their circle | 3.5 px left and 3.5 px low | 0 |
| Gaps in the row of dots under Play | 12 px beside the bar, 20 px elsewhere | 20 px everywhere |
| Row of dots at its first and last film | 4 px off the middle | centred |

- `tests/movies_phone.cjs` measures all four on Android widths of 320, 360 and 412 px and on the iPhone profile. Each check failed on the old styles.
- Files, Games and Leaderboard were measured too: their arrow is level with the title.
- `movies_home_layout`, `movies_search_bar`, `test_style_tokens` and `test_file_sizes` pass. `movies_visual` ran on a frozen copy of 3.23.1 with these styles, in the sizes for PC, Mac, tablet, Android and iPhone.
- Everything was emulated. A real phone with these styles remains.
