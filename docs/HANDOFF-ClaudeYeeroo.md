# Handoff to the ClaudeYeeroo subscription (2 Dec 2026, late evening)

The previous Claude Code session ran out of its weekly allowance (about 1 percent left). Read this file first, then `AGENTS.md` (project rules and the growing "Interface lessons" list) and the memory index at `C:\Users\7yeer\.claude\projects\C--Users-7yeer-Projects\memory\MEMORY.md` (40 short notes; read the ones that look relevant). Continue the work below. The owner is `7yeer` (Yeeroo). Keep replies short and direct, lead with the result, say what you could not test.

## Where everything lives

- Repo worktree: `C:\Users\7yeer\Projects\FamilyHub-claude-1.2.4`, branch `claude/files-wordle-1.2.4`, remote `origin` = `https://github.com/YeerooXY/FamilyHub` (public). Latest commit when this was written: `dd0add0`. Released tags: `v2.3.1` is the latest release. Everything after it is committed locally but NOT released and NOT deployed to the server.
- Server (live, family uses it): `familyhub@192.168.31.16`. ssh: `ssh -i .local/vm/id_ed25519 -o UserKnownHostsFile=.local/vm/known_hosts_server familyhub@192.168.31.16`, then `sudo -n ...`. Service `familyhub-music-web`, code at `/usr/local/lib/familyhub/mobile/music_web`, state at `/var/lib/familyhub-music/state`, config `/etc/familyhub-music-web/config.json` (holds secrets: NEVER print values, only key names). Public origin `https://yeeroo.taile0034e.ts.net:8444` (Tailscale only).
- Never print server secrets, no test windows on the owner's screen (run browser tests headless, in the background), confirm before restarting the server while someone is listening (check `journalctl -u familyhub-music-web | grep "resource presence"`: `presence=offline` means nobody), commits end with `Co-Authored-By: Claude Sonnet 5.5 <noreply@anthropic.com>` (or the model you are), no middle dots in UI copy, every file at most 500 lines (ratchet test `tests/test_file_sizes.py`), user-facing release notes as short bullets, every UI text through the localiser with Hungarian translations (run `python scripts/export-strings.py` after editing `Strings*.resx`).
- Stack: Flask server `music_web` (Python 3.13), MAUI Blazor app `clients/FamilyHub.App` (Windows, Android, iOS), shared `clients/FamilyHub.Client.Core`, browser tests `tests/*.cjs` (Playwright, run against the fixture host `tests/fixtures/music-popup-host`).

## How to build, test, release

- Server tests: `python scripts/run-server-tests.py` (about 1,160 tests; 9 known failures; the runner prints `NEW FAILURE` lines; must be 0 new). Single test: `cd tests && python -m unittest test_xyz` (tests import siblings, so run from `tests`).
- Core tests: `dotnet run --project clients/FamilyHub.Client.Core.Tests -v:q -nologo`.
- Browser tests: build the app `dotnet build clients/FamilyHub.App/FamilyHub.App.csproj -f net10.0-windows10.0.19041.0 -c Debug -p:Platform=x64`; stop old host `powershell -Command "Get-Process MusicPopupHost | Stop-Process -Force"`; `dotnet build tests/fixtures/music-popup-host -c Debug`; start `tests/fixtures/music-popup-host/bin/Debug/net10.0-windows10.0.19041.0/MusicPopupHost.exe` in the background (port 38869); run `node tests/<name>.cjs`. Passing today: leaderboard (5 profiles), movies_collections (6), movies_home_layout, movies_film_page, music_rapid_navigation, render_light, daily_wordle, wordle_partial_reveal, outage_states, music_quick_play (PC width). Known failing (old debt, not caused by recent work): `home_activity` (3rd profile), `music_popup_unification` (duplicate rows from kept-alive screens), `music_quick_play` at the 1920 TV width (June Echo ghost step).
- Release flow (Android is RELEASE-ONLY now, never Debug): bump `ApplicationDisplayVersion` and `ApplicationVersion` in `clients/FamilyHub.App/FamilyHub.App.csproj`, write `.local/release-notes-X.md`, commit, `git tag vX`, `git push origin claude/files-wordle-1.2.4 vX`, `gh workflow run native-ios.yml --ref vX -f allowance_checked=true`, `powershell -File .local/build-release.ps1` (Windows + Android, one APK for arm64 and arm32), `powershell -File scripts/publish-native-release.ps1 -NotesFile .local/release-notes-X.md -AllowBusy`. KNOWN SCRIPT FLAW: its draft verification fails ("package verification failed for android.json") and it may create duplicate drafts. Finish by hand: delete extra drafts (`gh release delete "vX" --yes`, repeat), then `python scripts/deploy-native-updates.py .local/artifacts/releases/vX --allow-busy` then `gh release edit vX --draft=false --latest`. When the iOS run succeeds: `powershell -File scripts/publish-ios-release.ps1 -RunId <run>` and `python scripts/deploy-native-updates.py .local/artifacts/releases/vX --platforms ios --allow-busy`. Also build and upload the Windows installer: `powershell -File scripts/build-windows-installer.ps1` then `gh release upload vX .local/artifacts/releases/vX/FamilyHub-Setup-X.exe` (Inno Setup via winget is installed; this single Setup.exe replaced the 776-file ZIP for family PCs). `deploy-native-updates.py` also ships `music_web/*.py` to the server and restarts it unless `--allow-busy` is wrong for the moment.
- Android signing: Xamarin debug keystore `%LOCALAPPDATA%\Xamarin\Mono for Android\debug.keystore` (alias androiddebugkey, pass android). Do not change the key (phones update in place). Back it up.

## Paddock workers (the cheap way to do big work)

Use `dock/start_task` via the `mcp__paddock__dock_call` tool (`workflow: "worktree"`, `owns` globs, `implementer`, `checks`). Read results with `dock/task_ledger`; avoid `dock/task_status` unless needed (huge output). Results of "needs-you" tasks are merged by hand: `git -C <worktree> add -A; git -C <worktree> diff --cached --binary <base> > x.patch; git apply --3way x.patch` (worktrees are in `C:\Users\7yeer\AppData\Roaming\Paddock\task-worktrees\<taskid>`). Resource-file conflicts in `Strings*.resx` and `index.html` are always additive: keep both sides. Never use accounts Claude2, the 2nd Codex account (cb75b00b...) or antigravity:default. Accounts to use: `codex:default` (gpt-6.2-sol, effort medium; allowance was at 0 and resets in 5-hour windows), `73d4d01e-b86f-484c-8ab9-9561100f25a6` (Antigravity StudentAnti, model `gemini-pro-orchestrator-neon`), `kiro:default` is OUT of free credits until 1 Jan 2027, `claude:default` is the old subscription (almost used up). Workers cannot run browsers well and often cannot run the search scripts; the lead runs `scripts/find-references.py` twice and `scripts/check-references.py <file>` for UI tasks (UI catalogue at `C:\Users\7yeer\Projects\ui-catalogue`).

## What is running right now (check with `dock/task_ledger`)

1. `634c008a` Song index v2 (Antigravity). Reworks `scripts/song-index-build.py` + `song-index-common.py` + `music_web/song_index*.py`: real MusicBrainz column layout (real samples are in `tests/fixtures/song_index_real/`), one entry per song, artists/albums tables, genres from the derived dump (CC BY-NC-SA, private use only), popularity from the last 60 days of ListenBrainz INCREMENTAL daily dumps (the full 264 GB listens dump is unusable; the first builder assumed a file that does not exist). When it finishes: merge, run tests, then run the build on the server: the MusicBrainz core dump (7.3 GB) is already cached in `/var/lib/familyhub-music/song-index-cache`; run with `sudo systemd-run --unit=... --uid=familyhub-writer --gid=familyhub-writer -p Nice=19 -p IOSchedulingClass=idle -p CPUQuota=600% -p MemoryMax=6G /usr/bin/python3 /usr/local/lib/familyhub/song-index-build.py --state-dir /var/lib/familyhub-music/state --cache-dir /var/lib/familyhub-music/song-index-cache --limit 4000000` (copy the new scripts to `/usr/local/lib/familyhub/` first). Server SSD has about 170 GB free; index target about 5 GB.
2. `7ad21b11` Better quality, app side (Codex): quality badge on songs, "Better quality" action, jobs in the activity area. Server side is merged (`docs/plans/better-quality-api.md`).

## Merged but not yet released or deployed (go into the next release, probably 2.4.0)

- Leaderboard (server `/api/leaderboard` + app screen), approved podium design.
- Movie collections (server `music_web/movie_collections.py` + app shelf `movie-collections.js`, bridge methods `MovieCollections` and `MovieCollectionRequest` in `MoviesView.razor`).
- Better quality server side (on-demand lossless job, add the rest of the album by default, 15 albums a day, `quality` field; `lossless_finder.py`, `better_quality.py`).
- Song index (old v1 code is in; v2 pending).
- Before releasing: deploy the server code (`deploy-native-updates.py`), then run the full checks above.

## Next features, in order

1. Finish and merge the two running workers above; run the song index build on the server.
2. Artist page and Album page in the app (designs approved by the owner: `docs/concepts/artist-album/artist-desktop.png`, `artist-phone.png`, `album-desktop.png`). Uses the song index API (`/api/songs/artists?q=`, `/api/songs/artist/<id>`, `/api/songs/album/<id>`, `/api/songs/lookup?q=`). Artist photos have no source yet: use the per-title colour-and-initial circle. Do a UI catalogue reference pass first.
3. Quick play uses the song index (more songs per artist, no extra YouTube calls for names).
4. Windows TV box: the owner is buying a used mini PC (candidates: Chuwi LarkBox X Ft 60,000 at gokupc.hu Győr, Firebat AM02 Ft 75,000 HDMI 2.0, HP ProDesk 600 G4 i5-8500T Ft 55,000 + active DisplayPort to HDMI 2.0 adapter). Needs 4K at 60 Hz (projector Optoma UHZ65UST, HDMI 2.0). When bought: Windows 11, Tailscale, FamilyHub auto-start full screen, 4K at 200 percent scale, and change the movie playback profile (`clients/FamilyHub.App/wwwroot/movie-playback-media.js`, `DeviceProfile`) so Windows asks for HEVC direct play when it can decode it (today only H.264 AAC is offered, so 4K gets converted by the server).
5. Mi Box 4 (Android TV, 192.168.31.216, 2 GB RAM, weak GPU): app installed (2.3.0). Network debugging switches off after each restart; owner re-enables it (Settings, Device preferences, Developer options). Profile `tv` exists (password in the owner's hands; do not write it down here) and now has its own Jellyfin account. Last measured: CPU about 0 to 10 percent but median frame 61 ms; the TV-light CSS pass (`tv-remote.css`, `render-light.css`) merged since, not yet re-measured on the box. Film playback failed with a bare video error; needs the box's own log (`adb logcat`) to see why. Possibly replace the box (owner is considering a mini PC instead).
6. File splitting (ratchet in `tests/test_file_sizes.py`): over 500 lines still: `music_web/__init__.py` (4,280; it is at its ceiling and must never grow, put new code in new modules), `music_web/static/app.js` (2,019), `music_web/static/shell.css` (1,488), `scripts/music-intake.py` (1,487). The deploy script does not ship `music_web/static/*`; changing that is part of splitting those two.

## Loose ends

- `scripts/publish-native-release.ps1` draft verification (see above).
- Server log line `Rejected request at None` every 15 seconds (an HTTP 400 from an unknown client; not identified).
- Windows crash recorder was added in 2.3.1 (`clients/FamilyHub.App/Platforms/Windows/WindowsCrashDiagnostics.cs`): after a Windows crash, read the server log (`journalctl -u familyhub-music-web | grep client_exit`) for the real exception. A family PC crashes with `CoreMessagingXP.dll` code 0xc000027b since 2.2.1.
- The in-app updater copies `Apply-Update.ps1` from the INSTALLED version in old installs; 2.3.1 uses the package's own script, so the update to 2.3.1 from older versions can still hit one "DLL in use" error (close FamilyHub fully and retry, or use `FamilyHub-Setup-X.exe`).
- Torrents: public torrents seed to 2x or 1x plus 10 GB, whichever comes first (`scripts/torrent-ratio-audit.py` on the server, run by `familyhub-torrent-ratio.timer`); the seeding page in the admin shows bytes still to upload.
- Server fixed on 2 Dec 2026: library index no longer goes "not ready" during background changes (it caused 8 s waits and 503s).
- Movies: Breaking Bad S04/S01 swap, Terminator 2 play test and Terminator 1 import, "Add this title" visual pass, Hungarian shows gap, library delta sync (old list, see memory notes).
- The leaderboard design concepts are in `docs/concepts/leaderboard/`; other concepts under `docs/concepts/`.

## Tips learned the hard way

- Blazor child components with `ShouldRender` gating skip updates; subscribe to `Player/Session.Changed` and call `InvokeAsync(StateHasChanged)`.
- Release APK needs the trim roots in the csproj (FamilyHub.App, Client.Core, Blazor assemblies) or Blazor fails with "FamilyHub needs to reload"; `AndroidLinkMode=None` breaks AOT.
- `[xml]$project.Project.PropertyGroup.ApplicationDisplayVersion` returns an array when the csproj has several PropertyGroups; scripts now take the first non-empty value.
- `pkill` does not see Windows processes from Git Bash; use `powershell -Command "Get-Process X | Stop-Process -Force"`.
- A test that measures an element right after opening an animated sheet must wait for `getAnimations()` to finish.
- Kept-alive screens (Music.razor view slots) mean selectors like `main:has(.quick-play)` or `body:has(.quick-play)` match hidden screens; scope to `.workspace[data-app-view="..."]`.

## Paddock itself (repo `C:\Users\7yeer\Projects\agent-dock`)

Improvements recommended on 2 Dec 2026 from real use. Batch 1 is running as task `f735dede` (Antigravity, in the agent-dock repo): brief `dock/task_status`, a `needs-verification` state for checks the worker could not run (plus `dock/verify_task`), `dock/close_tasks` (bulk, dry run), lighter `dock/task_ledger`. Merge it like any task (agent-dock has unrelated uncommitted changes in `.gitignore`, `.paddock/screens/targets.json`, `docs/optional-engineering-skills.md`: do not commit those with the task).

Batch 2, not started (touches process control and merging, needs care):
1. Quota failures keep partial work: state `paused: quota`, "continue on another account from this worktree".
2. Pre-flight allowance check: refuse or queue tasks for accounts at 0 percent or with stale readings (Codex and Kiro were started at 0 percent and died after an hour).
3. Talk to a running task: `dock/stop_task`, `dock/message_task`, and an `include` option on `dock/start_task` that copies uncommitted or new files into the worktree (the worktree is cut from HEAD at start; files committed afterwards are invisible to it).
4. One `dock/apply_task`: 3-way apply onto the current branch, union-merge of additive conflicts (Strings.resx and index.html conflicted three times, always keep both), run checks on the MERGED tree, never merge silently (some tasks were auto-accepted into the branch unreviewed and one broke the build).
5. Warn when two running tasks own overlapping `owns` globs; flag new files outside `owns` before merging; give workers a git-ignored scratch folder (stray `_init_patch.py` style files showed up).
6. Optional: a Paddock-run "checks" service (headless browser and dotnet tests in a controlled sandbox) so workers do not need shell allowlist exceptions.
