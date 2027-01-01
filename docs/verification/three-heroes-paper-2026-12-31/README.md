# The game with the heroes in the look "Paper theatre" (31 Dec 2026)

The owner chose this look on 31 December 2026 from [three pictures](../../concepts/three-heroes-look-2026-12-31/README.md). Heroes, rooms, objects and effects of the [made maps](../../plans/three-heroes/README.md) are now cut from paper: every sheet has a grain, a light upper edge and a shadow, and the stage sits in a blue cardboard frame. Rules, maps and keys are the same as before.

The canvas draws everything itself. There are no picture files, and the whole game is 361 KB, 55 KB packed. The files, since the same evening in `games_site/public/`: `paper.js` cuts a sheet, `pieces.js` holds heroes and objects, `scenery.js` rock, walls and plants, `draw.js` the camera and the order of the sheets.

## Checked

| What | How |
| --- | --- |
| Menu, choice of team and map, focus after every step, whole map, reset with undo, pause, a key pressed in the same moment as Start, five maps finished in the page, no cut or overlapping text from 820 to 2000 px | `tests/three_heroes_maps.cjs`, passed in Chromium and in WebKit |
| The rules and all 35 maps | `games_site/maker/maps.check.cjs`, passed |
| The four profiles, menu and game | Pictures in this folder: PC Chromium 1280 x 720, Mac WebKit 1440 x 900 at double density, Android and iPhone on their side and upright, 360 x 640. All emulated on a Windows PC |
| Reduced motion | On a map without spiky balls no dot changes by itself in either engine: waves, gems and eyes stand still and the camera jumps |
| In a frame on another site, with a policy that allows the game's own address only | Both engines: starts, takes the keys, asks for nothing outside |

## Speed

Time from one picture to the next with five heroes. The test draws without a graphics card, so real devices are faster.

| | Old look | Paper |
| --- | --- | --- |
| Chromium, 1440 x 900 at double density | 16.7 ms | 16.7 ms |
| WebKit, 844 x 390 at double density | 15.6 ms | 15.7 ms |
| WebKit, 1440 x 900 at double density | 29.7 ms | 31.0 ms |

The first version took 72 ms in WebKit. What helped: one plain colour behind the picture, its shadow and round corners drawn into the picture, sheets cut in the size they are shown, and new parts of the stage painted one or two for each picture, first where the view is going.

## Remaining

- Phones show the game correctly, but nobody can play it there: it had no touch buttons yet; they came with the [games site](../games-site-2026-12-31/README.md). A phone on its side leaves the stage 150 to 200 px, because the buttons take up to three rows, and the menu scrolls. Both belong to step 4 of the plan.
- Sounds.
- A real Mac, iPhone and Android phone.
