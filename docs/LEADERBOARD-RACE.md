# Leaderboard as a race (chosen by the owner, 26 December 2026)

Replaces the table of 10 December. Drafts: "Leaderboard drafts" (race, overview, records). Built on 26 December 2026; checks in `verification/leaderboard-race-2026-12-26/README.md`.

## Decisions

- Every game's page is a **race**: one lane per person, sorted, with the picture at the end of the bar and a crown for first place. The owner liked the podium's character, so each lane's bar is made of the game's own pieces (Wordle tiles, Sudoku squares, Topple blocks, Shapes pieces, the four Word Families colours, music bars, film strip).
- **All five games**, music and films. A first page shows first, second and third places per person and the leader of each game.
- **Records** once each, all time, with what they were: the word, the films, the song, the days. No Today column, one listening streak with the next best person, the newest on top.
- **Equal scores share a place.**

## Server (`music_web/leaderboards`)

- `leaderboard.py`: `ordered()` gives equal values the same rank (1, 1, 3). New categories `topple`, `shapes`, `wordfamilies` and `all`. `all` ranks by medals and sends each board's top three; it skips the slow parts (Jellyfin titles, genres) and today's Wordle while that is private. Keep the present fields: older apps still ask for them.
- `leaderboard_sudoku.py` becomes one module for the four stored games (`fitness_store.shared(kind, 5000)`). Statistics: solved, hard boards solved, fastest hard board (without hints), longest daily streak; Topple also boards in the fewest moves (`len(path) == best`), Word Families wins without a mistake. One result per board, the best one. Keep Sudoku's `best_seconds` and `daily_solved`.
- `leaderboard_records.py`: a `detail` and a `next` (best of another person) on each holding. The song comes from `history.events(owner)` of that day, the films from the reader's items last played that day (add `SeriesName`). Drop "First recorded listening day" and "Top listener", and merge the streaks per person into `listening-streak`. Add game records: fastest hard Sudoku and Shapes, longest Topple way without a wasted move, fastest Word Families without a mistake.
- Update `docs/SECURITY_REVIEW.md` and `tests/test_leaderboard.py`.

## App

- Row of game icons that scrolls sideways: All, Records, the games, Music, Movies. Below it one button for the statistic and one for the period; both open the app's sheet. All time is the default.
- A lane shows the name, how far the next place is, and the value at the right end of the name line. In the draft the value sat in the bar and the picture hid it on short bars.
- A tap on a lane opens that person's sheet: every statistic with its place, and the favourites the server already sends (word, artist, song, genre, title). It replaces "Me".
- Online now stays: a button on the first page on phones, the column on wide windows.
- The Records sheet stopped 72 px short of the right edge on the owner's phone (`.lb-records-sheet` sets its own width). Records become a page.
- Tests that read this screen: `leaderboard`, `home_activity`, `daily_wordle`, `wordle_partial_reveal`, `server_dashboard`, `hub_visual`, `outage_states`, `app_switcher_navigation`, `support/music_popup_settings.cjs`.
