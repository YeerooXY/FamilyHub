# The first room of the three-hero game

25 December 2026. Step 1 of the [plan](../../plans/three-heroes/README.md): one room with plain shapes, one person switching between the heroes, Reset room with Undo, and Pause. It runs from a file on the PC and is not part of the app yet.

## Checked

- `node docs/plans/three-heroes/play/play.test.cjs`: the room is solved from start to doors without a fall; the same presses give the same room, also after the state has been turned into text and back; whole numbers only; each pool takes the two other heroes; nobody jumps over the wide pools; every gem can be reached; the gate waits for whoever stands in it; Reset keeps the clock and counts.
- `node tests/three_heroes.cjs [folder] [chromium|webkit]`: the same solution with real key presses; Start, Reset room, Undo reset, Pause by key, by button and when the window loses the focus; the focus after each of them; Tab, Enter, Space and Escape; twelve quick presses on Reset; 900 x 600 to 2560 x 1300 without sideways scroll or cut text.
- Both pass in Windows Chromium and in WebKit, the engine of Safari. Screenshots were looked at.

## Found and fixed

- Undo reset was on the screen with nothing to undo: the button's own `display` won over `hidden`.
- A second quick press on Reset room replaced what Undo would bring back.
- A key pressed and let go between two steps did nothing.
- The right lift took 17 seconds for a round. It takes 12 now.
- A ball that tipped over an edge was thrown to the far end of the floor.

## Remaining

Whether it is fun to play is for the owner to say. No gamepad, touch buttons or sound. No real Mac.
