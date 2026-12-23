# Movies: automatic subtitles and sound, 23 December 2026

The server adds English and Hungarian subtitles and missing sound by itself. The window that confirms a download has no
switches for them any more. [How it works](../../ACQUISITION.md#automatic-subtitles-and-sound).

**App.** All 33 `tests/movies_*.cjs`, `movie_missing_seasons`, `movie_picks` and `movie_release_quality` pass on Windows
Chromium, Mac WebKit, Pixel 7 and iPhone 13. All are emulated with Playwright. Real phones and a real Mac remain.

- Confirm download shows the film, the file, Cancel and Download. Tab and Shift+Tab stay inside it, Escape returns to the
  Download button, and Enter starts the download.
- A finished film shows Play. "Fetching Hungarian audio" is gone.
- The player looks for a missing subtitle in every film, also in one that FamilyHub imported.

**Server.** All 1,500 server tests pass on Windows. In Linux with real FFmpeg files 1,499 ran: matching sound of another
copy, another cut and a shifted copy, RAR volumes, the day's download limits, a restart between two steps, films other people
asked for, and seasons all pass. Three music tests fail there in 3.7.0 as well, and the style tests need Git, so they ran on
Windows only. The seven archive tests also pass on the server with its own 7-Zip and real RAR volumes.

**Dry run on the real server, 23 December 2026.** The final code read the real library and wrote nothing to it.

| Step | Result |
| --- | --- |
| Read the library | 380 titles in 0.2 s |
| Subtitles inside five episodes, 0.07 to 5.9 GB | 4 to 43 s each, with 284 to 729 lines |
| Search for sound | Six searches, each with a fitting copy; nothing was downloaded |
| Match two real copies of one film, 2 h 46 min | Certain, shifted by 1.02 s, 11 minutes, at most 301 MB of memory |

**Not checked here.** An automatic download from the private tracker, from the search to the finished sound. The first one
happens on the server after the update.

Screenshots of the four profiles stay on this PC: `confirm-download.png`.
