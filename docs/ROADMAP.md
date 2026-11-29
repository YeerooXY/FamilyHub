# FamilyHub roadmap

One place for what ships next. Shipped work is in the GitHub releases and git tags (latest: v2.0.2). Release steps are in [PLATFORM_RELEASE_PLAN.md](PLATFORM_RELEASE_PLAN.md).

## Next release: 2.0.3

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
