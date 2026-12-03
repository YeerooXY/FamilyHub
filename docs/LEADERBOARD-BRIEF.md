# Leaderboard: one screen for every category

Owner-approved design: the podium stage (`docs/concepts/leaderboard/concept-a-podium.png`) with one screen per category: `podium-wordle.png`, `podium-music.png`, `podium-movies.png`, `podium-records.png` in `docs/concepts/leaderboard/`. They are text-free concepts: all text is live and translated. Follow the composition and behaviour, not the artwork. Open the images and describe each in one sentence in your first report.

## What the owner asked for

- One unified Leaderboard screen. It also holds the Wordle results, which leave the Wordle screen so that screen no longer scrolls.
- **Categories**: Wordle, Music, Movies, Records. **Periods**: Today, Weekly, Monthly, All time.
- Everything we store that is interesting is shown. Rows show every stat of the category; the podium ranks by the selected stat.
- A "Me" view next to "Everyone": the same screen with my own values, my rank per stat and the gap to first place.
- The online column on the right shows who is online now (the existing online data). It closes and reopens with a chevron, like the left rail.
- The left rail holds the four categories and collapses. The period switch is at the top centre. Desktop fills the window; a phone gets its own layout (below).

## Data per category

**Wordle** (source: the Wordle store, `/api/wordle/stats`): per profile and period: win rate, longest streak (best streak within the period; all time uses the best ever), average guesses on won games, games played in hard mode and how many of those were won, favourite word (the guess used most). Stat selector chips: Win rate (default podium order), Longest streak, Average guesses, Hard mode. Today's Wordle boards stay hidden until every profile has finished, exactly as today: before that, Today shows only my own row and one line saying that results appear when everyone has finished.

**Music** (source: listening stats and history): per profile and period: listening time, plays, favourite genre, most replayed song, favourite artist. Podium by listening time. Rankings for song, artist and genre per period come from the listening events (kept for 12 months); All time means the last 12 months for those three and the full daily totals for listening time. Say so on the screen in one short line.

**Movies**: per profile and period: minutes watched (from the stored watch seconds per day), most rewatched title, favourite genre. The last two come from Jellyfin per-user data (play counts and genres of watched items), read with the profile's existing Jellyfin session in `movies.py`. If Jellyfin cannot be read, the row shows minutes only and a short note. Podium by minutes watched.

**Records**: every record has a holder for the chosen period and a holder for all time, both shown. Existing: busiest family day, biggest solo day, longest family streak, longest listening streak (per person), first recorded listening day, top listener this week. Add: Wordle (longest streak, fastest win, fewest guesses in a win) and Movies (most minutes in one day). The podium counts records held in the chosen period; with All time it counts all records held. Layout: the plaque shelf of `podium-records.png`, newest record glowing.

## API (the server worker builds it; the app worker codes against it and a fixture)

`GET /api/leaderboard?category=wordle|music|movies|records&period=today|week|month|all&sort=<stat>` for a signed-in profile. Same session, family-mode and rate-limit rules as the neighbouring routes; add it to `docs/SECURITY_REVIEW.md`. Response:

```
{ "category": "wordle", "period": "week", "as_of": "2026-12-01", "sort": "win_rate",
  "stats": [{"id": "win_rate", "unit": "percent", "higher_is_better": true}, ...],
  "rows": [{"profile_id": "...", "name": "...", "rank": 1, "values": {"win_rate": 83, "longest_streak": 5, "avg_guesses": 3.8, "hard_played": 4, "hard_won": 3, "favourite_word": "crane"}}],
  "me": {"rank": 2, "gap": {"win_rate": 12}},
  "hidden": null,
  "notes": ["Music rankings cover the last 12 months."],
  "records": [{"id": "wordle-streak", "title_key": "...", "category": "wordle", "period": {"holder": {...}, "value": 5, "day": "..."}, "all_time": {"holder": {...}, "value": 9, "day": "..."}}] }
```
`hidden` is `{"reason": "wordle_today_waiting"}` when today's Wordle results are not yet public. Values are numbers or strings, never preformatted text; labels come from the app's localiser. Rows are sorted by the selected stat, ties broken by name. `records` is returned only for category `records`. Put the code in new modules (for example `music_web/leaderboards/leaderboard.py` plus one small module per category), a small register hook in `__init__.py` (it must not grow past its size ceiling), and tests per category and period, including the empty state and the Wordle hidden rule.

## App

Replace the current Leaderboard view and remove the Wordle statistics from the Wordle screen (it stays one screen high). Small components, never one big file: screen, category rail, period switch, podium, ranked row (one per category), stat chips, records shelf, online column, "Me" panel, plus a shared motion style file with reduced-motion variants. Every file at most 500 lines. Animations: transform and opacity only, 150 to 300 ms, one easing; the podium discs rise when data arrives; switching category or period crossfades without the layout jumping; reduced motion shows the new state at once.

Phone: the rail becomes a row of four category chips under the title; the period switch is a horizontal segmented control; the podium is smaller; each row shows rank, avatar, name and the selected stat, and expands on tap to show the rest; the online column becomes a sheet opened from a button; targets 44 px or larger.
Television width (1920 px): larger type, 60 px targets, 4 px focus ring, arrow keys between rail, period switch, rows.
States: loading keeps the layout; empty period says how the view fills; error says what happened and offers Try again with no raw HTTP codes; stale snapshot as in the interface lessons. Keyboard: Tab, Shift+Tab, Enter, Space, arrows in the rail and period switch; focus never falls to the body after a category or period change. All text through the localiser with Hungarian translations (no middle dots).

## References and checks

Before designing a row or a screen state, run `python scripts/find-references.py "<query>"` at least twice (for example "leaderboard ranking list", "podium") and list at least 3 real catalogue screens you used in `docs/references/leaderboard-<server|app>.md` in the format of `docs/references/example-quick-play.md`; `python scripts/check-references.py <that file>` must pass. The catalogue's images are other makers' work: use them for ideas only, never copy or commit them.

Checks: server `python scripts/run-server-tests.py` with 0 new failures; app builds (Windows and Android), `dotnet run --project clients/FamilyHub.Client.Core.Tests -v:q -nologo` (and Player, ServerWork); a fixture API in the popup host (a new `LeaderboardFixture.cs`) so the browser test `tests/leaderboard.cjs` can run on the four default profiles plus 1920; the existing Wordle and activity tests updated for the moved statistics. Report what you could not run.
