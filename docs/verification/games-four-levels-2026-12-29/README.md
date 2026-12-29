# Four levels, falling tiles and numbers (29 December 2026)

Requested by the owner: an Impossible level for Sudoku, Shapes and Topple, a Hard level between Medium and the old hard boards, and a new element for Topple and Shapes (pick A: falling tiles, counting squares).

- `HardBoards.Levels` (1 January 2027) is the first day of the new Hard dailies. Boards, links and results from before stay as they were. Move the day later if the release comes after it.
- Hard and Impossible boards are lists in `clients/FamilyHub.Client.Core/Data`, found by `BoardMaker`: `dotnet run -c Release --project clients/FamilyHub.Client.Core.Tests -- make-boards FOLDER [LIST] [COUNT]`.
- Topple: Hard takes 28 to 35 moves, Impossible at least 40. The shortest way crosses at least two falling tiles and would be at least six moves shorter if they stayed (eight for Impossible).
- Shapes: one solution, and several without the numbers. Hard has nine pieces, Impossible eleven.
- Sudoku: Impossible needs the hard steps several times and never a guess (`SudokuLogic`).

Checked with `falling_and_numbers`, `hard_boards`, `topple`, `shapes`, `shapes_best`, `shapes_hints`, `sudoku_games`, `sudoku_finish`, `wordle_reel`, `game_training`, `game_share` and `game_sounds` on simulated Windows Chrome, Mac Safari, Android Chrome and iPhone Safari profiles, with 360 px, a phone on its side and Hungarian. Real phones are still to be checked.
