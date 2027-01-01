# Watching together (30 Dec 2026)

Films and series, on each person's own device. The room lives on the server (`music_web/listening/watch_together.py`); `movie-watch.js` keeps the film with the others, `movie-watch-ui.js` draws the pill, the list, the break card and the chat, `WatchInvite.razor` shows an invitation on any screen of the app. The look follows the approved concepts `watch-B-fullscreen-player`, `watch-break-toilet` and `watch-chat-bubbles` (30 Nov 2026). The + in the pill and the popup for an invitation have no concept of their own: the + is part of the approved pill, and the popup is the one that listening together uses.

## How it behaves

- Play starts the film at once for the person who pressed it, and the others catch up. A jump, the end of a break and a new title start everyone at the same moment.
- A device that runs out of film holds the others up at most three times in ten minutes, then it catches up by itself.
- Without an answer from the server for 8 seconds the film goes on alone, and joins the others again when the connection returns. During a break it stays paused.
- Someone who is alone never waits. A server restart ends the room.
- A chat message leaves when its place gets too small, oldest first. The newest one stays and ends with dots after a whole line.
- With others the automatic skipping of intros is off, because one person's setting would move everybody's film. The Skip button stays.

## Checked

| What | How |
| --- | --- |
| Room rules, limits, access | `test_watch_together.py`, 21 tests |
| Two and three people: pause, play, jump, slow device, stall, break, next title, a title one person cannot open, lost connection, locked phone, chat, a message longer than its place, keyboard, focus, names, pulling a sheet down | `tests/movies_watch.cjs`, five groups, on Chromium 1280 x 720, WebKit 1280 x 720, Pixel 7 and iPhone 13 |
| The invitation in the app's own screens, from the popup to the film, through the end screen and back | `tests/watch_invite.cjs`, PC Chromium, Mac WebKit, Android 360 px and iPhone 13, English and Hungarian |
| Layout: nothing overlaps, no scrolling | Nine windows from 360 x 640 to 1920 x 1080 and 2000 x 1000, five people, long messages, Hungarian |
| Real video (VP9, Chromium) | Two viewers stayed within 0.06 s after joining, playing, jumping and a break |
| Reduced motion | No animation, the glow stays |

All devices were emulated on a Windows PC. Open: two real devices in one room, a real iPhone, Android phone, Mac and television, and a film that the server converts while it plays.

The screen after the film has [its own record](../end-of-session-2026-12-30/README.md).

Pictures: `pc-chromium-en`, `mac-webkit-hu`, `android-chromium-hu`, `iphone-webkit-en`, `iphone-side-webkit-hu`, `tv-chromium-en`, `window-2000`, `invitation`.
