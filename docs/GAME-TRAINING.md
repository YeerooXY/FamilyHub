# Game training (requested by the owner, 26 December 2026)

Built on 26 December 2026 and released in 3.10.0; the Topple patterns below came after it. The server keeps what a person has learned (`music_web/training_kind.py`).

- Sudoku, Topple, Shapes and every later game teach strategies for solving their boards. Wordle and Word Families have none.
- The game's start offers two ways in: play, or training.
- Training is ordered by how difficult the strategy is, from newbie to expert.

## Design (the owner chose starting screen A)

`docs/concepts/game-training/draft.html` draws them with the app's own styles; `?v=a`, `b` or `c` is a starting screen, `?v=sudoku`, `topple` or `shapes` a lesson. The pictures beside it are 390 x 780 phones. The record of the finished screens is in `docs/verification/game-training-2026-12-26`.

X-Wing, Y-Wing and the forcing chain are explained one idea at a time (owner, 29 December 2026: the rule in one sentence was hard to understand): the first board goes through both cases with Next and Back, the others do the same with Show me. `SudokuWalk` holds the steps.

Every starting screen switches between Play and Training. A lesson is four small boards of one strategy: the first is shown, the player does the rest, and "Show me" lights the reason. Every strategy is open from the start. Training results stay out of best times and the leaderboard.

| Level | Sudoku | Topple | Shapes |
| --- | --- | --- | --- |
| Newbie | Last number, Only place left | Stand and lie, Roll sideways | Corners first, Turn and flip |
| Beginner | Only number left, Pencil notes | Three tiles forward, One tile forward, Two tiles forward, Change lanes | Awkward pieces first, Along the edge |
| Skilled | Pairs, Locked in a line | Where to turn, One tile diagonally, Go around, Back from the hole | Count the gap, Around the barriers |
| Advanced | Hidden pairs, Triples | Cross weak tiles, Switch and bridge | Narrow passages, Two pieces as one |
| Expert | X-Wing, Y-Wing, Forcing chain | Lifts, Falling tiles, Read the board | Two dots at a ring, Numbers on barriers, Light and dark squares |

The owner asked on 26 December 2026 for patterns to know by heart in Topple instead of a lesson on the fewest moves: how many moves and tiles each takes, and where the block can turn. From standing to standing:

| Pattern | Moves | Tiles |
| --- | --- | --- |
| 3 forward | 2 | 4 in a line |
| 1 forward | 3 | 6, 2 by 3 |
| 2 forward | 4 | 8, 3 by 3 without the one in between |
| 3 along, 1 aside | 3 | 6, 3 in each lane |
| 1 diagonally | 6 | 8, 3 by 3 without a corner |

The first board of a pattern has only these tiles, and Show me lights the tiles of the way before the block moves.

## How it is built

- `clients/FamilyHub.Client.Core/GameTraining.cs` lists the strategies; `SudokuTraining`, `ToppleTraining` and `ShapesTraining` hold the lessons, with four boards each in the `.Boards.cs` files. The core tests prove every board: its answer follows from the strategy and is the only one.
- `GameTrainingView` is the lesson page, with one board component per game. `TrainingList` is the list, and `TrainingPicture` draws each picture from the strategy's own first board.
- A later game adds its strategies to `GameTraining`, a board component, and `Progress` and `Lessons` to its `PuzzleChooser`.
- `tests/game_training.cjs` plays all 140 boards to the end and measures every lesson in both languages.

## Sounds

See [Game sounds](GAME-SOUNDS.md).
