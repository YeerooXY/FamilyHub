# The screen after a film watched together (30 Dec 2026)

It follows the approved concept A (`end-of-session-A-choice-tiles`, 29 Nov 2026): faces on top, large tiles for the next title, leaving and rating, over the whole window, once the credits roll. `movie-watch-end.js` and `movie-watch-end.css` draw it, `movie-watch-choose.js` has the bar in the library, `movie-hearts.js` the ratings, and `music_web/movie/movie_trakt.py` keeps them.

## How it behaves

- It opens for everyone at once when the credits begin: at the credits segment or the last chapter, otherwise in the last 30 seconds. It steps aside for a scene after the credits and comes back at the end. Somebody who goes back into the film closes it for everyone.
- Nothing starts by itself while others watch. The first tile plays the next episode for everyone, or opens the library to pick another title.
- Whoever picks sees a small bar in the library with the others' faces. The others read "Choosing now: June". What is played there starts for everyone. The X on the bar goes back to the others.
- One to five hearts per person, saved at once and changeable later. Each face carries its own number, and title pages show the family's average. An episode rates its series. A home video has no number in the outside catalogues, so it has no hearts.
- "Back to the film" is each person's own choice. A small "What next?" button brings the screen back.
- Presses in the first 0.6 seconds are ignored, because they were meant for the film.

## Checked

| What | How |
| --- | --- |
| Hearts on the server: who may give them, wrong values, series and films apart, backup | `test_movie_trakt.py`, `test_watch_together.py` (choosing, credits) |
| Opening, keys, focus, quick presses, a failed save, the end of the film, chat, leaving, a scene after the credits, picking, two people picking at once, a trailer, everybody leaving, a lost connection, a break, Android Back, a double tap | `tests/movies_watch_end.cjs`, six groups, on Chromium 1280 x 720, Pixel 7 and iPhone 13 (WebKit) |
| Hearts and picking through the app itself and the server's own routes | `tests/watch_invite.cjs`, PC Chromium, Mac WebKit, Android 360 px and iPhone 13 |
| Layout: every part inside its tile, 44 px targets, no scrolling, no cut text | 640 x 330, 750 x 342, 360 x 640, 800 x 700, 1100 x 560, 1280 x 720, 2000 x 1000, 1920 x 1080, Pixel 7 and iPhone 13, one to five people, English and Hungarian |
| Reduced motion and effects off | No opening movement, no growing; the glow stays |

All devices were emulated on a Windows PC. Open: a real iPhone, Android phone, Mac and television.

Pictures: `pc-chromium-en`, `mac-webkit-hu`, `phones` (Pixel 7, 360 px, iPhone 13), `iphone-side-webkit-hu`, `tv-and-2000`, `app-choosing` (the bar in the app's own screens).
