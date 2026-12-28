# Game sounds

Every action in the five games has a sound (owner, 27 December 2026). `wwwroot/game-sounds.js` holds the list: a name, its recording in `wwwroot/sounds` and how loud it plays. Sudoku's three runs come from `scripts/make-sudoku-sounds.py`. Wordle's endings, badges and new word come from `scripts/make-wordle-sounds.py`, and its typing, deleting and landing answer from `scripts/make-wordle-keys.py`. The other recordings are made with Codex's sound model, mono, 32 kHz, with a peak of -8 dB. The plop of a Shapes piece is synthesized. Settings, General, Game sounds sets how loud they are on a device; 0 is off.

| Game | Family of sounds |
| --- | --- |
| Wordle | Marimba notes that climb with the letters, ceramic for the tiles (higher from grey to yellow to green), a wooden wheel after a lost word. Seven endings: five wins that grow with the luck of the last word (the steps of its glow), a win with the last guess, a loss. A new word rings two notes; a rare one climbs on into glass. Every badge of a guess has its own sound (`scripts/make-wordle-badge-sounds.py`), heard as soon as the last tile has turned and again at the end of the game |
| Word Families | Paper cards |
| Sudoku | Pencil, eraser, paper; a run up for a full row, column or box, richer for two at once and richest for all three, only when every number in it is right; a finish for easy, medium, hard and a new best time; a short note for the ninth of a number |
| Topple | Stone |
| Shapes | Wood |
| Every game | Buttons, windows, a new board (`scripts/make-new-game-sound.py`: a breath of air, notes that run up and a chord), a puzzle sent or received, right, wrong, solved, a new best |

- C# plays one with `JS.PlayGameSound("name", afterMs)`. Scripts call `play(name, afterMs, pitch)`.
- A button without a sound of its own ticks softly. `quiet` waits 90 ms and stays out when anything else was heard, so a press makes one sound.
- Nothing plays while the app is in the background, and closing Wordle cancels the sounds that were still to come.
- A new game: add its recordings to the list, call `PlayGameSound` where the action succeeds, and add its actions to `tests/game_sounds.cjs`.

# The day change

A daily board with a move in it stays after midnight, also after the app restarts, until it is solved or one more day has passed (`DailyBoard` in the client core). A board nobody touched moves on. Yesterday's board shows its date. An unfinished daily Sudoku also waits in the New puzzle window.

Wordle's server keeps giving yesterday's word to someone who has guesses in it (`/api/wordle/today?unfinished=1`), accepts guesses for it, and hides its answer in Past words until it is finished. Then the board offers today's word. A free-play word stays, and only the daily word behind it changes.

`tests/game_midnight.cjs` covers the five games.
