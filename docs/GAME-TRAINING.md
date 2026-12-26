# Game training (requested by the owner, 26 December 2026)

Built on 26 December 2026, not released yet. The server needs the same update: it keeps what a person has learned (`music_web/training_kind.py`).

- Sudoku, Topple, Shapes and every later game teach strategies for solving their boards. Wordle and Word Families have none.
- The game's start offers two ways in: play, or training.
- Training is ordered by how difficult the strategy is, from newbie to expert.

## Design (the owner chose starting screen A)

`docs/concepts/game-training/draft.html` draws them with the app's own styles; `?v=a`, `b` or `c` is a starting screen, `?v=sudoku`, `topple` or `shapes` a lesson. The pictures beside it are 390 x 780 phones. The record of the finished screens is in `docs/verification/game-training-2026-12-26`.

Every starting screen switches between Play and Training. A lesson is four small boards of one strategy: the first is shown, the player does the rest, and "Show me" lights the reason. Every strategy is open from the start. Training results stay out of best times and the leaderboard.

| Level | Sudoku | Topple | Shapes |
| --- | --- | --- | --- |
| Newbie | Last number, Only place left | Stand and lie, Roll sideways | Corners first, Turn and flip |
| Beginner | Only number left, Pencil notes | Every third tile, Change lanes | Awkward pieces first, Along the edge |
| Skilled | Pairs, Locked in a line | Back from the hole, Cross weak tiles | Count the gap, Around the barriers |
| Advanced | Hidden pairs, Triples | Switch and bridge, Go around | Narrow passages, Two pieces as one |
| Expert | X-Wing, Y-Wing | Lifts, The fewest moves | Two dots at a ring, Light and dark squares |

## How it is built

- `clients/FamilyHub.Client.Core/GameTraining.cs` lists the strategies; `SudokuTraining`, `ToppleTraining` and `ShapesTraining` hold the lessons, with four boards each in the `.Boards.cs` files. The core tests prove every board: its answer follows from the strategy and is the only one.
- `GameTrainingView` is the lesson page, with one board component per game. `TrainingList` is the list, and `TrainingPicture` draws each picture from the strategy's own first board.
- A later game adds its strategies to `GameTraining`, a board component, and `Progress` and `Lessons` to its `PuzzleChooser`.
- `tests/game_training.cjs` plays all 120 boards to the end and measures every lesson in both languages.

## Sounds

`wwwroot/game-sounds.js` plays 23 short recordings made with Codex's sound model (`wwwroot/sounds`): stone in Topple, pencil and eraser in Sudoku, wood in the Shapes lessons, and the marks for right, wrong, solved and a new best. Shapes has its own wood sounds for picking up, putting back, turning, flipping, a piece that does not fit, a hint and Clear all; a piece set down keeps its synthesized plop. Settings, General, Game sounds switches all of them off on a device.
