# FamilyHub roadmap

One place for what ships next. Shipped work is in the GitHub releases and git tags (latest: v2.0.3). Release steps are in [PLATFORM_RELEASE_PLAN.md](PLATFORM_RELEASE_PLAN.md).

## Next release: 2.1.0 (iOS included)

- New FamilyHub house icon and startup intro (generic app tiles fly into the house; Hungarian TV, cloud and files tiles included).
- Home: Online now moved off the Songs tab onto the FamilyHub hub; a menu for someone watching a film says watching together is not available yet.
- Library: imported songs are listed at once and play from the original until their finished version exists.
- Wordle: a day's word can be chosen by an administrator (for example Lunda on 1 Dec 2026); Wordle results in the leaderboard; today's boards of other profiles stay hidden until every profile has finished, earlier days are open to everyone; yesterday's recap shows once.
- Movies: iPhone start waits for the stream playlist; Back returns to the series screen; changing season keeps the scroll position.
- Quick play: a busy answer while looking up the next song no longer stops the queue.
- Server: season search keeps packs named "Season 2 S02"; requests wait 8 s, not 120 s, on the first library scan after a restart.

## 2.1.1

- Quick play menu shows no tracks (investigate first: every genre or only some).
- App switcher panel: the switches go straight to the app's main screen.
- Wordle: a screen for administrators to choose a day's word (today the API `PUT /api/wordle/overrides` and the file `.wordle-overrides.json` do it). After the puzzle (owner, 30 Nov 2026): the word's meaning in English and Hungarian, its phonetics, and a picture only for tangible things (objects), never for abstract words such as 'worth'. Sources: Free Dictionary API for English meaning and phonetics (Wiktionary as backup, credited); an offline translation (Argos Translate on the server) for the Hungarian meaning; a picture from the Wikipedia page summary thumbnail when the word is a tangible noun with its own page (not a disambiguation page), otherwise a Meshy drawing with no text, made once and stored. Everything is fetched once per word after the day's puzzle ends and cached. Special words such as Lunda use text and a picture chosen by the owner and never ask the free sources.
- Split the biggest files into modules before they grow more: `music_web/__init__.py` (4,264 lines), `wwwroot/movies.js` (5,994), `Pages/Music.razor` (2,653), `scripts/music-intake.py` (1,487). Behaviour must not change; split one area at a time with its tests.
- Bugs and small visual or functional improvements that turn up before 2.2.0 go here (the last small number of the minor version; if a minor version already shipped, the next patch number).

## 2.2.0

- Watch together for movies and series (synced playback). Layout chosen 30 Nov 2026: full screen (concept B). Controls and a small pill with the viewers' avatars and an Invite button appear only when the cursor moves. Break: a toilet-symbol button that anyone can press; it pauses the playback for everyone. Each person has their own state: pressing the button marks that person as away (during a break anyone else can press it too, which extends the break for them, useful for long films), and pressing it again marks them ready. The card shows every person's state with a ring (green with a check when ready). Playback resumes by itself once everyone is ready. Approved design: `.local/2.2.0-concepts/watch-break-toilet.png`. The full-screen player with the viewer pill and the chat bubbles are approved (30 Nov 2026). Chat: nothing shows until someone chooses to write; the chat exists only during a shared session; each message shows as a small bubble with the sender's avatar, also over a full-screen film, and barely disturbs the picture. Needs a finished design (Meshy concept per element) before building.
 Reactions and chat are the same thing in the first version, see the next point. Reactions, first version (owner, 30 Nov 2026): a chat bubble with text and the sender's avatar next to it; no reaction buttons yet. Layout still to choose between side panel (A) and full-screen overlay (B), see `.local/2.2.0-concepts/`.
- End-of-session screen: choose what to do after a shared session. Design chosen 29 Nov 2026: concept A (avatars on top, large icon tiles). Actions: Watch next (for a series: the next episode; for a film: pick another), Rate the movie, Quit the session. Concept B is dropped. Concept: `.local/2.2.0-concepts/end-of-session-A-choice-tiles.png`. Shown full screen, and only once the credits start rolling (owner, 30 Nov 2026).
- Wordle group results as a full-screen view (owner, 30 Nov 2026, concept A of `.local/2.2.0-concepts/`): the big board is the winner's; the smaller boards are everyone else's, in a column that scrolls downward. Each shows the words, the times and the badges.

## 3.0.0

- Roles: others use chosen parts of the server with reduced rights; family keeps the larger roles. Changes the access model, so a major version.

## 3.1.0

- Host the Wordle part for other people, after style checks of the Wordle app. Needs the roles from 3.0.0.

## Released: 2.0.3

Done on the branch, not released:
- Quick play screen (genre, language, era, artists; live preview) and `POST /api/quickplay`.
- Folder import from the old 4 TB drive, with the speed-ups (skipped per-job preparation, 2 s budget rescan, normal-priority import lock, glitch tolerance for old MP3s).
- Release years for Quick play era filtering (`song_facts`).
- Update panel "Later" button sizing; a second launch of the app brings the open window to the front.
- Server watchdog: restarts the web service with a thread dump when every HTTP worker is stuck.

Open before 2.0.3:
1. Find why all HTTP workers jam (thread dump arrives in the service log on the next jam: `journalctl -u familyhub-music-web`). Then resume the Nemozoli import (request file `.folder-import.paused.json` in the intake workspace, rename it back to `.folder-import.json`).
2. Cold start: first play of a new song takes 30 to 70 s. Lines up with the phone's presence going offline mid-play. Read the lease-wait log lines.
3. Quick play screen designs (Meshy concept per new element) and a four-device check.
4. Check the release-year lookup progresses so the era filter works.

## Quick play, second pass (concept B, 29 Nov 2026)

Concept images: `.local/quickplay-concept-B.png` (PC), `.local/quickplay-concept-phone.png` (phone). They are layout only; the real chips keep real text.

Default first, settings second (owner review, 29 Nov 2026): people will not configure unless they want to.
- Quick play opens on a calm default: one large Play "based on your listening" and a row of ready-made presets (top genres, one per top genre, a mix around the most played artist). One tap plays. A "Customise" button reveals the full screen (genres, artists, era, language, switches) for people who want it.
- One generator for everything: presets, the customise screen, tapping a song and the next song in the queue all produce the same settings object (genres, artists, era, language, discovery share, left-out artists). Tapping a song sets that artist as the seed, with similar songs mixed in by the same rules.

2.0.3:
- Genre pills ordered by what the person plays most, then by library size. The search field is the first item of the same scrollable row; the right edge fades.
- Artists row of round pictures instead of typing: the most-played artists first, then a divider and artists close to their listening (Deezer related artists, cached), each marked with a small badge. No "gems" wording.
- Shuffle again becomes an icon button next to Play, with a tooltip and an accessible name.
- Badges on song rows: "New to you" (on the server, never played by this person) and "Not on the server yet" (downloads when played). Same height, no clipped text, readable at phone width.

2.1.0, with the auto player (the list is built in full when Generate is pressed):
- A discovery setting with three buckets per slot: familiar songs, unplayed songs or artists already on the server, and artists outside the server. Defaults and odds are capped (never two discovery songs in a row; for example light 15%, medium 25%, adventurous 40%).
- Outside the server: take an artist the person plays, ask Deezer for related artists (cached for a week), pick one that has few or no songs here, add one of its top tracks, then continue with the normal rules. Checked on 29 Nov 2026: The Prodigy lists The Chemical Brothers as its third related artist and Deezer returns their top tracks ("Go", "Galvanize", "Hey Boy Hey Girl").
- With 10,000+ songs, work from an artist table (plays per artist, songs per artist, genre) in the library index, never from scanning songs.

## 2.1.0: auto player

- Next-song choice formula: how likely the next song is by the same artist as the last one (owner expects "fairly high": after a Skillet song, mostly Skillet and close neighbours), then related artists. Today: the seed song, up to 3 more by the same artist from the library, then Deezer artist radio and related artists, at most 4 per artist. Needs its own planning pass.
- Warm the next queue song (metadata lookup) so a fresh next song starts at once. Depends on the search warm-up helper.
- Lyrics: no popup when the lookup fails (done in 2.0.3). Add a quiet lyrics button later if wanted.
- Show "Downloading audio" in the row of the song being fetched instead of a bar across the window.

## Earlier plans (kept for reference)

- [docs/design/1-6-0-plan.md](design/1-6-0-plan.md): 1.6.0 movies plan.
- [design/music-v2/ASTRA_PLAN.md](../design/music-v2/ASTRA_PLAN.md): Music v2 design plan.

## Branches

All releases up to 2.0.2 live on `claude/files-wordle-1.2.4`; `main` is 156 commits behind it. The live server runs this branch's code.
