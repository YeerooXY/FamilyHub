# Game training (requested by the owner, 26 December 2026)

Not designed or built yet. Comes after the race leaderboard (`docs/LEADERBOARD-RACE.md`).

- Sudoku, Topple, Shapes and every later game teach strategies for solving their boards. Wordle and Word Families have none.
- The game's start offers two ways in: play, or training.
- Training is ordered by how difficult the strategy is, from newbie to expert.

## Drafts (26 December 2026, waiting for the owner's choice)

`docs/concepts/game-training/draft.html` draws them with the app's own styles; `?v=a`, `b` or `c` is a starting screen, `?v=sudoku`, `topple` or `shapes` a lesson. The pictures beside it are 390 x 780 phones. Computer sizes, the light theme and Hungarian come with the build.

Every starting screen switches between Play and Training. A lesson is four small boards of one strategy: the first is shown, the player does the rest, and "Show me" lights the reason. Every strategy is open from the start. Training results stay out of best times and the leaderboard.

| Level | Sudoku | Topple | Shapes |
| --- | --- | --- | --- |
| Newbie | Last number, Only place left | Stand and lie, Roll sideways | Corners first, Turn and flip |
| Beginner | Only number left, Pencil notes | Every third tile, Change lanes | Awkward pieces first, Along the edge |
| Skilled | Pairs, Locked in a line | Back from the hole, Cross weak tiles | Count the gap, Around the barriers |
| Advanced | Hidden pairs, Triples | Switch and bridge, Turn in a corner | Narrow passages, Two pieces as one |
| Expert | X-Wing, Y-Wing | Lifts, The fewest moves | Two dots at a ring, Light and dark squares |
