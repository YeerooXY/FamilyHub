# A co-operative puzzle game for three heroes

Plan of 25 December 2026. The owner approved the first step and asked for a reset button and the other controls for the host. Names are working names.

One to five heroes start a map together and all of them have to reach their doors. Every map needs the whole team. A daily map has three stages, is meant to take 8 to 12 minutes, and is the same for the whole family. The plan began with three heroes, hence the name.

![Layout sketch of an example room](room.png)

The sketch shows where things are. The look is a paper theatre, chosen by the owner on 31 December 2026 and drawn in the made maps: [record](../../verification/three-heroes-paper-2026-12-31/README.md).

**Made maps can be played:** start `games_site/start.cmd`, alone or with others by a link ([games site](../../../games_site/README.md)). `node games_site/maker/maps.check.cjs` tries the rules and plays all 35 maps to the end, `node tests/three_heroes_maps.cjs` checks the page.

**The first room** is hand-made and has the older rules: open [play/index.html](play/index.html) in a browser on the PC. `node docs/plans/three-heroes/play/play.test.cjs` checks the rules and plays the room to the end, `node tests/three_heroes.cjs` does the same with real key presses.

## The heroes

| | Ember, orange | Tide, blue | Quartz, violet | Volt, pink | Gale, mint |
| --- | --- | --- | --- | --- | --- |
| Crosses | lava | water | acid | current | thorns |
| Moves | fastest | jumps highest | slowest, jumps lowest, weighs two | normal | glides while Jump is held |
| Can do | light torches | fill bowls | bend light, push stone, hold heavy plates down | close circuits | turn wheels |

A team of one to five takes them in this order. Black pools and spikes stop everybody.

Whoever falls is back after a second, on the last safe floor they stood on. Nobody else has to wait and nothing in the map changes back.

## The enemies

Three spiky balls, drawn by us, as the owner described them on 25 December. Each stays in its own pit.

| | Behaviour | How to get past |
| --- | --- | --- |
| Red | Fast, cannot jump. Shakes, then rolls and cannot turn | Jump over it, or let it run into the edge of its pit, which dazes it |
| Yellow | Jumps so well that nobody gets over it | Run below it while it is in the air |
| Green | In between: walks after its prey and hops when it is close | Jump early, or outrun it |

Two balls that touch blow each other up, and a cracked wall next to them breaks. A round stone that rolls into a ball does the same. Some gates can only be opened this way.

## What maps are made of

- Plates that work while somebody stands on them, levers, keys with doors, and switches that flip lamps.
- Things only one hero can use: torch, bowl, light, circuit, wheel.
- Boxes, round stones and heavy stones that fill a hole and hold the plate in it down.
- Scales that want an exact weight, lifts that need power, ledges to climb and to drop through.
- Pools, black pools, spikes, cracked walls and gems. Gems are extra; each belongs to one hero.

What belongs together carries the same sign, a shape and a colour. A gate opens when all its signs are on.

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

- Everyone plays on their own device: Windows, Android or iPhone. The picture follows your hero, the others show at its edge, and one key shows the whole map.
- PC: arrow keys or WASD, Space to jump, E to use, or a gamepad. Phone, held sideways: left and right under one thumb, jump and use under the other.
- With fewer than three people, a free hero can be taken over at any time with one press. One person can play all three.
- Open the game, press Play together, and the others get an invitation. Someone who loses the connection can come back into the same room.
- Each finished stage is a checkpoint. The result is the time, the gems found and the number of restarts.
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

## A new map every day

Maps put together from random squares are either dull or impossible. `games_site/maker/make.js` and `solve.js` make them like this:

1. A map has three stages. Each stage has one lane for every hero, with a pool only that hero can cross. More players therefore get a bigger map, and everybody has a lane of their own. A single player gets two lanes.
2. In the first and last stage the lanes open each other's gates. The middle stage is either lamps with switches, where every lane has to flip something in every answer, or scales.
3. Prove it. The program first measures with the real movement where each hero can walk and jump, then goes through every state the team can get into. A stage is kept only if the team can finish it. In the first and last stage it also checks that no smaller team can, and that sixty random starts can still be finished, so nobody can spoil the map.
4. Share it. Everybody has something to do in every stage, and nobody has more than two things more than another.
5. Play it. The program plays the solution with key presses, past spiky balls and all. The presses are stored with the map, so a test can play every stored map again in a second.
6. Of several candidates for a stage the one with the most turns between the heroes and the most kinds of objects stays.

On 25 December 35 maps, seven for each team size, took two minutes on the PC. The program needs 14 to 52 steps for them. A year for all five sizes would take about two hours. The maps are made ahead and kept in a file, so every device has the same map and a phone never has to calculate one.

Not measured yet: how hard the maps feel to people. After each map everyone can say "too easy", "good" or "too hard", and the next batch uses the answers.

## How it works technically

- The game runs in the page's own script on a canvas at 60 steps a second, with whole numbers only, so every device calculates the same.
- One player's device, a PC if there is one, decides what happens; the others send their key presses. Your own hero moves at once and is corrected if needed. If that player leaves, another device takes over.
- The server passes the messages on. FamilyHub's server program cannot keep a live line open, so this needs a small second service behind the same address and the same sign-in. At home the server answers this PC in about 1 ms.
- Rules, solver and bot are the same code, so a map that is proven on the PC is playable on the phone.
- The canvas draws the paper look without picture files: `games_site/public/paper.js` cuts a sheet with its shadow, `pieces.js` holds heroes and objects, `scenery.js` rock and walls, `draw.js` the camera.

Main risks: movement that does not feel good (step 3 answers this), pushing and carrying each other over a slow mobile connection, and parts repeating too often (there are about 15 kinds so far).

## Order of work

1. Done on 25 December: one hand-made room on the PC, one person switching between the heroes, with Reset, Undo and Pause.
2. Done on 25 December: all objects, the three balls, five heroes, the map maker with its proof, and 35 maps on the PC.
3. The owner plays some of them and says whether moving and solving is fun, and what is too easy or too hard.
4. Done on 31 December, on the PC only: several devices together, touch buttons, gamepads and the host's controls, on a [website of its own](../games-with-friends.md). Left out for now: Skip room, hints and checkpoints.
5. The look. Done on 31 December: heroes, rooms and movement as a paper theatre, chosen from [three pictures](../../concepts/three-heroes-look-2026-12-31/README.md). Sounds are still missing.
6. The daily map in Games with results, streak, statistics and watching others who are still playing.

Each step ends with something to play. Steps 4 and 6 change the server and need the owner's yes.

## More than five heroes

Tried on 31 December with made-up heroes. Six work with the present map maker, but its last stage takes about 27 seconds for each try, and neither of two tries was good. A sixth hero needs a pool, an ability and a look of its own. Eight failed in the first stage and need a better map maker first. For bigger groups, teams of up to five that race on the same map would need no new heroes.

## To decide

- Which flash game the spiky balls come from, if somebody remembers it. They are drawn new, because the original pictures belong to someone else and this repository is public.
