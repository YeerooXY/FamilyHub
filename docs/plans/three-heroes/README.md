# A co-operative puzzle game for three heroes

Plan of 25 December 2026. The owner approved the first step and asked for a reset button and the other controls for the host. Names are working names.

Three heroes start in a room together and all three have to reach their doors. Every room needs all of them. A daily map has five rooms, takes a team 8 to 12 minutes, and is the same for the whole family.

![Layout sketch of an example room](room.png)

The sketch shows where things are. The look is chosen later from pictures.

**Step 1 can be played:** open [play/index.html](play/index.html) in a browser on the PC. `node docs/plans/three-heroes/play/play.test.cjs` checks the rules and plays the room to the end, `node tests/three_heroes.cjs` does the same with real key presses.

## The heroes

| | Ember, orange | Tide, blue | Quartz, violet |
| --- | --- | --- | --- |
| Crosses | lava | water | acid |
| Moves | fastest, normal jump | normal speed, highest jump | slowest, lowest jump |
| Can do | light torches, melt ice | put out fires, fill tanks so that floats rise | bend light, push heavy boxes, hold heavy buttons down |
| Cannot do | too light for heavy buttons and boxes | blocked by ice | cannot reach a ledge two squares up without a box or a lift |

The wrong pool sends a hero back to the start of the room. Black pools stop all three: they need a bridge, a lift or a box.

## The enemies

Three spiky balls, drawn by us. Each one has a weakness, and each one is also useful.

| | Behaviour | Weakness | Useful because |
| --- | --- | --- | --- |
| Red | Rolls fast at whoever is on its floor | Cannot brake: runs into walls and is dazed for two seconds, or falls into a pool | Breaks cracked walls when it hits them |
| Yellow | Jumps very high, from floor to floor | Crouches for half a second first and cannot steer in the air; a low ceiling keeps it down | Its landing presses springs and tilts seesaws |
| Green | Follows the nearest hero at walking pace, with a small hop | Freezes while light shines on it | Heavy enough to hold a button down |

Touching one sends the hero back to the start of the room. The others keep what they have done.

## What rooms are made of

- Buttons that work while held, levers that stay, and switches with a timer.
- Gates, and curtains in a hero's colour that only this hero can pass.
- Lifts, bridges, floats, heavy and light boxes, ice.
- Light: lamps, mirrors that turn, Quartz as a living mirror, and eyes that open something while lit.
- Lava, water, acid and black pools.

## The room in the sketch

1. Quartz stands in the light and bends it up to the eye. The yellow gate stays open for as long as Quartz stays.
2. Tide runs through the gate, swims across and pulls the lever. Both lifts start.
3. Ember climbs the step, lures the red ball into the lava, crosses the lava and lights both torches. The bridge over the black pool appears.
4. Quartz can leave the light now, takes the left lift, crosses the acid and then the bridge, and passes under the yellow ball while it is in the air.
5. The green ball follows Quartz onto the heavy button. It holds the exits open, so all three can go in.

What the first version in `play/` measures and does:

- Ember runs 7.5 squares a second and jumps 2.9 squares high, Tide 6.3 and 3.9, Quartz 5 and 1.9. A jump pressed a tenth of a second too early or too late still counts, and a short press makes a small jump.
- Nobody can jump over the 8-square pools. Quartz cannot jump over the black pool. Ember and Tide can jump over the acid and the black pool, which are four squares wide, once the left lift runs. A hero who falls late in the room gets back up that way, and Quartz still needs both torches.
- Heroes walk through each other and cannot stand on each other yet.
- The red ball shakes for half a second before it rolls and does not see a hero who stands in a pool. The yellow one aims at the place where its target stood when it left the ground. The green one takes a step down of one square and never enters a pool.
- The gate waits while somebody stands in it.
- The played solution takes 41 seconds without a fall. Six gems are extra.

## How it is played

- Everyone plays on their own device: Windows, Android or iPhone. The whole room is on the screen, so nothing scrolls.
- PC: arrow keys or WASD, Space to jump, E to use, or a gamepad. Phone, held sideways: left and right under one thumb, jump and use under the other.
- With fewer than three people, a free hero can be taken over at any time with one press. One person can play all three.
- Open the game, press Play together, and the others get an invitation. Someone who loses the connection can come back into the same room.
- Each finished room is a checkpoint. The result is the time, the gems found and the number of restarts.
- Hint: after two minutes in a room, the next object to use lights up. The result says how many hints it took, as in Shapes.

## What the host can do

The host is whoever opened the game. A Host button next to the room's name opens these:

| Control | What it does |
| --- | --- |
| Reset room | Puts all heroes, enemies, boxes, levers and gates back to the start of the room. Undo stays on the screen for five seconds, so it asks nothing first. It counts as one restart. Pressed again within the five seconds, it is still one restart, and Undo goes back to before the first press. |
| Restart map | Back to the first room, with the time at zero. Asks first. |
| Pause for everyone | Stops heroes, enemies and the clock for all until the host goes on. |
| Heroes | Shows who plays which hero. The host can swap them, and free the hero of somebody who left. |
| Invite | Sends the invitation again or to one more person. |
| Remove from the game | For a device that is stuck or was left on. That person can be invited again. |
| Make host | Hands the role to somebody else. It also moves by itself when the host leaves. |
| Skip room | Appears after the room has taken eight minutes or three resets. The result says which rooms were skipped. |
| End game | Ends it for everyone and keeps the finished rooms. Asks first. |

Everyone else has Ask for a reset. The host sees who asked and resets with one tap. On a PC the host can press Backspace for Reset room and P for Pause. A phone's Back button opens the menu and never leaves the game by itself.

A fourth player gets a fourth hero and maps made for four, after the version for three works. The map maker takes the list of heroes as its input from the start, so this is an addition.

## A new map every day

Maps put together from random squares are either dull or impossible. This is how each map is made:

1. Pick the day's subject (light, water levels, enemies as weights and so on) and a chain of steps such as "gate needs light, light needs Quartz, Quartz is behind acid".
2. Build five rooms from hand-made room parts whose doors, pools, buttons and enemies can be changed. The first room is short and introduces the subject; the last one combines everything.
3. Prove it. A solver goes through every state a room can get into. The room is kept only if three heroes can finish it, two cannot, and no move leaves the team stuck.
4. Play it. A bot plays the solution with the real movement rules, so every jump is possible with some room to spare. The difficulty is in the thinking.
5. Rate it. Kept are maps with 25 to 45 team steps, at least three moments when all three are needed at once, and nobody waiting longer than 20 seconds in the best solution.
6. Of many candidates the best ones stay, and the same subject does not return for a week.

The maps are made ahead on the PC, a year at a time, and kept in a file on the server, as the hard Shapes boards are kept in the app. Every device then has the same map, and a phone never has to calculate one.

After each map everyone can say "too easy", "good" or "too hard". The next batch uses these answers.

## How it works technically

- The game runs in the page's own script on a canvas at 60 steps a second, with whole numbers only, so every device calculates the same.
- One player's device, a PC if there is one, decides what happens; the others send their key presses. Your own hero moves at once and is corrected if needed. If that player leaves, another device takes over.
- The server passes the messages on. FamilyHub's server program cannot keep a live line open, so this needs a small second service behind the same address and the same sign-in. At home the server answers this PC in about 1 ms.
- Rules, solver and bot are the same code, so a map that is proven on the PC is playable on the phone.

Main risks: movement that does not feel good (step 1 answers this first), pushing and carrying each other over a slow mobile connection, and room parts repeating too often (step 4 needs at least 40 of them).

## Order of work

1. One hand-made room with plain shapes on the PC, one person switching between the heroes, with Reset room, Undo and Pause. Decide whether moving and solving is fun.
2. Three devices together, with touch buttons, gamepads and the rest of the host's controls.
3. All objects and the three enemies, in ten hand-made rooms the family can try.
4. The map maker with its proof, bot and rating, then a year of maps.
5. The look: three pictures to choose from, then the heroes, rooms, sounds and movement in that style.
6. The daily map in Games with results, streak, statistics and watching others who are still playing.

Each step ends with something to play. Steps 2 and 6 change the server and need the owner's yes.

## To decide

- Three heroes first and a fourth later, or four from the start.
- Everyone on their own device, or also several people at one PC.
- Which flash game the spiky balls come from, so that they can move the same way. They are drawn new, because the original pictures belong to someone else and this repository is public.
