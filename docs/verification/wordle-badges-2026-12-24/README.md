# Wordle badges, 24 December 2026

ADOBE for ABODE, every letter right and two of them swapped, was called Excellent. It is now Unlucky, with its own face. The
rules behind all badges changed with it: a guess is marked down only when another word people know would have done clearly
better on average, and a word that could still be the answer is never a Blunder.

**Rules.** `music_web/wordgame/wordle_rules.py` and `WordleGrades.cs` in the client library grade alike. Both read
`tests/fixtures/wordle-grades.json`, 84 made-up games written by `scripts/make-wordle-grades.py`.

| Badge | A guess that did not win gets it when |
| --- | --- |
| Unlucky | every letter was right in the wrong order, the last guess fitted every clue, or a solid choice left over 35% of the words |
| Family word | the app picked it as the first word of the day and it left many words |
| Good | it left at most 15% of the words or one word, or it left at most 35% and cost at most 0.25 guesses |
| Inaccuracy | it cost 0.25 to 0.4 guesses, or more while leaving at most 35% |
| Mistake | it cost more and either could be the answer, cost at most 0.65 guesses, or left at most 60% |
| Blunder | it could not be the answer and ruled out almost nothing, or it ended the game without fitting the clues |

The cost is how many more guesses the word needs on average than the best word most people know. Brilliant, Excellent, Book,
Miss, Dice roll and the family's own words keep their rules.

195 finished games, 842 guesses, graded before and after: Blunder 22 to 7, Mistake 47 to 11, Inaccuracy 116 to 56, Good 163
to 232, Unlucky 0 to 47. The app and the server disagreed on 25 of those guesses before. One game takes at most 0.09 s.

**Screens.** `node tests/wordle_badges.cjs` passes in English and Hungarian on Windows Chromium 1280 × 900, Mac WebKit 850 × 900,
Pixel 7, 360 × 740, iPhone 13, 320 × 640 and an iPhone 13 on its side. All are emulated with Playwright. Real phones and a real
Mac remain.

- In the list the words left, the badge and the time keep apart, also with "12,345" words and "123:45". Lists narrower than
  540 px show the number alone, as the board does.
- The badge sits in the middle of its button, 44 px on touch screens. A tapped badge grows and glows.
- The board and the list show the same badges, and past words explain theirs with a tap or a key.
- On short windows the number stands beside the badge, and no badge touches the next row.
- Keyboard: Tab, Shift+Tab, Enter and Space open and close a meaning, and the badge keeps the focus.

`daily_wordle`, `daily_wordle_phone`, `game_share`, `games_hub_phone` and all other `tests/wordle_*.cjs` pass as well.

Screenshots and the badges at 16, 20 and 24 px on dark and light stay on this PC: `badges.png`, `badge-sizes.png`.
