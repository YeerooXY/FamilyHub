# The games site

A website where people play our games together by opening a link. It holds the game with the [heroes](../docs/plans/three-heroes/README.md) and, under `/bricks/`, a game for one or two in which balls push blocks off the stage. It knows nothing of the family's server. It is not online; it runs on this PC only.

## Start it

- `start.cmd`: only this PC can open it. The browser opens by itself.
- `start-at-home.cmd`: phones and other PCs in the same Wi-Fi can open it too. The window shows the address.

Closing the window stops the site. It needs Node and nothing else. `public/index.html` also opens as a file, for one player.

## People

- Five heroes, so up to five people play at once. A room holds twelve; the others watch and take a hero when one is free.
- The team is as large as the number of people, until the host chooses another size. With fewer people than heroes, one person switches between the free ones.
- The host is whoever opened the room. The host starts, pauses, resets, and can hand the role on or remove somebody. If the host is gone for eight seconds, somebody else takes over.
- Whoever loses the connection comes back to the same place, and their hero is free meanwhile.

## In the FamilyHub app

The app carries `public/` under `wwwroot/arcade` and shows both games on its Games screen, for one player (`ArcadeView.razor`, `arcade.js`). `public/inside.js` reads the app's language and loudness and hides what only the site can do.

## Files

| | |
| --- | --- |
| `public/rules.js`, `maps.js` | The rules in whole numbers, and 44 maps |
| `public/room.js` | One room: people, heroes, clock, the list of key presses. Runs in the page, on this PC and later at a host |
| `public/match.js`, `device.js` | One device: it plays ahead and repeats the last moments when an earlier press of a teammate arrives |
| `public/link.js`, `controls.js`, `windows.js`, `texts.js`, `main.js` | Line, keys and touch, windows, English and Hungarian, the page |
| `public/draw.js`, `pieces.js`, `scenery.js`, `paper.js` | The picture |
| `public/bricks/` | The block game: `physics.js`, `rules.js`, `levels.js`, `room.js` and its page. Only shots are sent; every device computes the same |
| `public/bricks/custom.js`, `editor.js` | Levels that people build: their text for links and rooms, what is wrong with one, and the editor. They are kept in the browser; the site stores none |
| `sounds/` | The recordings. `maker/sounds.py` and `maker/brick_sounds.py` pack them for the pages |
| `local.mjs` | The server for this PC |
| `maker/` | Makes the maps and proves that they can be finished. `screens.js` holds the one-screen maps; `bricks.cjs` searches solutions for the block game, kept in `bricks-proofs.json` |

## Tests

- `node tests/games_room.cjs manners`, `solutions 0`, `solutions 1`, `chaos 1 60`: rooms over simulated lines
- `node tests/games_site.cjs <folder> chromium|webkit`: several people in real browsers
- `node tests/games_site_looks.cjs <folder> pc|narrow|wide|mac|android|iphone|small`: every window, with pictures
- `node tests/three_heroes_maps.cjs <folder> chromium|webkit`: one player
- `node games_site/maker/maps.check.cjs`: rules and maps
- `node tests/games_bricks.cjs levels`, `format`, `editor chromium`, `editor webkit`, `alone chromium`, `alone webkit`, `pair`, `looks`: the block game
