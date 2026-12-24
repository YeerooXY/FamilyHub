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

**The first night, 24 December 2026.** 3.7.1 found Hungarian sound for a season by itself and added it to all six episodes,
one every 14 to 33 minutes. Each track begins with its episode. The subtitles went wrong: compared with the times of the
subtitles inside the films, eight of fifteen titles had lines out of place by more than a second, one of them by almost
five minutes. One Hungarian subtitle had its first hundred lines half a minute early, although it followed an English one
that was right.

## 24 December 2026: new timing for subtitles

The new code ran on the real server with real films and real downloads, and wrote only to a scratch folder. The numbers are
the share of lines that begin within half a second of a line inside the film. Languages split their lines differently, so a
subtitle in its right place reaches about 65 to 100%. One that is seconds off still reaches up to 25% by chance.

| Video | As downloaded | By the film's own subtitles | By its sound |
| --- | --- | --- | --- |
| Film, 74 GB | 7 to 11% | 88 to 96% | |
| Film, 68 GB, four downloads | 1 to 20% | 93 to 100% | |
| Film, 62 GB, longer cut | 14 to 15% | 99% | |
| Film, 53 GB, loud music | 6 to 21% | 96 to 98% | 94 to 98% |
| Film, 9 GB | 18 to 100% | 78 to 99% | 75 to 100% |
| Film, 6 GB | 3 to 10% | 80 to 98% | 81 to 98% |
| Film, 5 GB | 88 to 89% | 89% | 89% |
| Film, 1 GB, three downloads | 23 to 25% | 64 to 72% | 52 to 62% |
| Episode, 5 GB, three downloads | 23 to 26% | 80 to 86% | 74 to 81% |
| Episode, 1 GB, three downloads | 2 to 74% | 75 to 100% | 72 to 100% |
| Episode, 0.5 GB | 12 to 24% | 76 to 86% | 77 to 87% |

- **Time.** At most 33 s for each subtitle by the film's own subtitles. By the sound 3 to 74 s for files up to 9 GB and eight
  minutes for 53 GB.
- **Wrong subtitles.** From 1 on, a subtitle counts as the right one. Those of other films reached 0.43 at most, the right ones
  0.86 to 8.5. Two of these stayed below 1: one made for a television copy with other cuts, and one compared with a track
  that only translates signs. FamilyHub then goes on to the sound and to the next download.
- **The whole run.** On scratch copies of four titles on the server, with real searches and downloads, lines that were 26 and
  30 seconds off ended within 0.2 seconds. A title whose lines were in place needed no download, and a missing Hungarian
  subtitle was found and timed. The run took 20 seconds and four downloads.
- **Another cut.** The first English and Hungarian downloads for a film of 137 minutes were made for its longer cut and reached
  0.37 and 0.41. The next ones on the list were made for the right cut and reached 8.1 and 4.4.
- **A busy disk.** On the server FFprobe once needed more than its four seconds to open the 53 GB film, and its English
  subtitle went without the sound. Background work now waits a minute; the number above comes from the same sound on a PC.
- **Sound that begins late.** FFprobe does not see that a track starts 20 seconds into a film. Such a track was written 20
  seconds early; now its silence is kept. No track on the server was affected.
- **Tests.** 1,536 server tests pass on Windows. In Linux the same three music tests fail as before. When all files run at
  once, a test of who is online fails now and then, also in 3.7.1, and one test could not delete its temporary folder; both
  pass on their own. The style tests ran on Windows only.
- **Player.** The label under a subtitle now says "Synced to the film's own subtitles", because they can be in any language. It
  fits beside its button in English and Hungarian at 360, 390, 750 × 342 and 1280 px, and `movies_subtitles` and
  `movies_subtitle_wait` pass on eight emulated profiles.

**Not checked here.** The replacement of the badly timed subtitles on the server, which starts after the update, and somebody
watching with them.

Screenshots of the four profiles stay on this PC: `confirm-download.png`.
