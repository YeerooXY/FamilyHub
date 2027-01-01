# FamilyHub roadmap

One place for what ships next. Shipped work is in the GitHub releases and git tags (latest: v3.23.1, 30 Dec 2026). Release steps are in [PLATFORM_RELEASE_PLAN.md](PLATFORM_RELEASE_PLAN.md).

## Built, not released yet (31 Dec 2026)

The server goes first; the older apps keep working with it. Each record names what still has to be tried on a real device. [The draft of the release](plans/next-release-2026-12-31.md) lists the repaired faults and what was chosen along the way.

| What | More |
| --- | --- |
| Watching films and series together: in step, with breaks, chat and invitations | [Record](verification/watch-together-2026-12-30/README.md) |
| The screen after a shared film: the next one, hearts, quit | [Record](verification/end-of-session-2026-12-30/README.md) |
| Wordle: an administrator chooses a day's word, its text and its picture | [Record](verification/wordle-special-days-2026-12-31/README.md) |
| Volume, shuffle, repeat and stop on another device, and presses that arrive at once | [Record](verification/device-controls-2026-12-31/README.md) |
| Music asked for by name on any device, with access keys for other programs | [Record](verification/access-keys-2026-12-31/README.md), [voice guide](VOICE.md) |
| Home Assistant: every device of a person as a media player | [Record](verification/home-assistant-2026-12-31/README.md), [guide](HOME_ASSISTANT.md) |
| Heart rate from a watch after the workout, through Health Connect on Android | [Record](verification/watch-heart-rate-2026-12-31/README.md), [guide](HEART_RATE.md) |

## Waiting for the owner

- Games with friends (asked for on 31 Dec 2026): people outside the family play with us and get the games only. The games site with the heroes runs on this PC ([record](verification/games-site-2026-12-31/README.md)). Putting it online or into Discord needs a yes and the owner's own accounts. Plan: [games-with-friends](plans/games-with-friends.md).
- Three heroes: 35 maps are playable on a PC, in the look "Paper theatre" that the owner chose on 31 Dec 2026 ([record](verification/three-heroes-paper-2026-12-31/README.md)). The owner plays some and says whether it is fun. Several devices play together on the games site. The daily map needs a yes. Plan: [three-heroes](plans/three-heroes/README.md).
- Roles: other people use chosen parts of the server with reduced rights; family keeps the larger roles. To decide: which parts they may see and what they may do there. It changes who can open what, so it is a major version.
- Hearts for a film also when watching alone.

## Later

- Wordle for other people, after style checks of the Wordle app. Needs the roles.
- Native video player (owner, 30 Nov 2026): a native engine behind our own interface (original picture and sound, TrueHD/Atmos passthrough to the soundbar, picture subtitles, no server conversion). It is a big release of its own. The Windows spike failed for a transparent web layer over a native video in one window (see `docs/PLAN-2.2.0.md`, section 7); Android and iPhone are untested.
- Heart rate from Apple Health, after a test of the permission on the iPhone. Plan: [watch-heart-rate](plans/watch-heart-rate.md).
- Small faults found on the way, not changed: [open findings](plans/open-findings-2026-12-31.md).
- Ideas, not decided: music in Android Auto, a name of its own for each device, bike rides and walks from the watch as activities.

## Decisions that hold

- Watching together (layout chosen 30 Nov 2026): full screen, concept B. Controls and a small pill with the viewers' avatars and an Invite button appear only when the cursor moves. Break: a toilet-symbol button that anyone can press; it pauses the playback for everyone. Each person has their own state: pressing the button marks that person as away (during a break anyone else can press it too, which extends the break for them, useful for long films), and pressing it again marks them ready. The card shows every person's state with a ring (green with a check when ready). Playback resumes by itself once everyone is ready. Approved design: `.local/2.2.0-concepts/watch-break-toilet.png`. The full-screen player with the viewer pill and the chat bubbles are approved (30 Nov 2026). Chat: nothing shows until someone chooses to write; the chat exists only during a shared session; each message shows as a small bubble with the sender's avatar, also over a full-screen film, and barely disturbs the picture. Reactions and chat are the same thing in the first version (owner, 30 Nov 2026): a chat bubble with text and the sender's avatar next to it; no reaction buttons yet.
- End-of-session screen: choose what to do after a shared session. Design chosen 29 Nov 2026: concept A (avatars on top, large icon tiles). Actions: Watch next (for a series: the next episode; for a film: pick another), Rate the movie, Quit the session. Concept B is dropped. Concept: `.local/2.2.0-concepts/end-of-session-A-choice-tiles.png`. Shown full screen, and only once the credits start rolling (owner, 30 Nov 2026).

## Older lists

From November 2026, kept as they were. Most of this shipped long ago; nobody has checked it again point by point.

### Released: 2.0.3

Done on the branch, not released:
- Quick play screen (genre, language, era, artists; live preview) and `POST /api/quickplay`.
- Folder import from the old 4 TB drive, with the speed-ups (skipped per-job preparation, 2 s budget rescan, normal-priority import lock, glitch tolerance for old MP3s).
- Release years for Quick play era filtering (`song_facts`).
- Update panel "Later" button sizing; a second launch of the app brings the open window to the front.
- Server watchdog: restarts the web service with a thread dump when every HTTP worker is stuck.

Open before 2.0.3:
1. Find why all HTTP workers jam (thread dump arrives in the service log on the next jam: `journalctl -u familyhub-music-web`). Then resume the playlist import (request file `.folder-import.paused.json` in the intake workspace, rename it back to `.folder-import.json`).
2. Cold start: first play of a new song takes 30 to 70 s. Lines up with the phone's presence going offline mid-play. Read the lease-wait log lines.
3. Quick play screen designs (Meshy concept per new element) and a four-device check.
4. Check the release-year lookup progresses so the era filter works.

### Quick play, second pass (concept B, 29 Nov 2026)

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

### 2.1.0: auto player

- Next-song choice formula: how likely the next song is by the same artist as the last one (owner expects "fairly high": after a Skillet song, mostly Skillet and close neighbours), then related artists. Today: the seed song, up to 3 more by the same artist from the library, then Deezer artist radio and related artists, at most 4 per artist. Needs its own planning pass.
- Warm the next queue song (metadata lookup) so a fresh next song starts at once. Depends on the search warm-up helper.
- Lyrics: no popup when the lookup fails (done in 2.0.3). Add a quiet lyrics button later if wanted.
- Show "Downloading audio" in the row of the song being fetched instead of a bar across the window.

## Earlier plans (kept for reference)

- [docs/design/1-6-0-plan.md](design/1-6-0-plan.md): 1.6.0 movies plan.
- [design/music-v2/ASTRA_PLAN.md](../design/music-v2/ASTRA_PLAN.md): Music v2 design plan.

## Branches

Since 8 Dec 2026 all releases are built from `main`; the old `claude/files-wordle-1.2.4` branch was merged into it and deleted.
