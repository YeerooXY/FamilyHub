# Films saved on a device, 27 December 2026

The device saves the small video pieces that the player also streams (1080p at 8 Mbit/s, or the original picture when it is
a small H.264 film). The library's own file never leaves the server.

Before the first piece is sent, the server checks the copy: no programs beside or inside it, a real video container, and a
ClamAV scan of the first and last 20 MB, everything attached to the film, and the files beside it. The middle of a large
film is not scanned. Each piece is built anew by Jellyfin, so files hidden in the container are not carried over. Without a running
scanner nothing is saved (`scripts/server/install-clamav.sh`).

Checked with `tests/movies_saves.cjs`: Windows Chromium 1280 and 2000, Android 360 and Pixel 7, a phone on its side, Mac
WebKit and iPhone WebKit, in English and Hungarian. All of these are emulated. A film made with ffmpeg was played, resumed,
subtitled and watched to its end in installed Chrome. `FilmSaverChecks.cs` covers lost connections, Wi-Fi, pause, restart,
full devices, films still downloading and deleting after watching. `test_movie_saves.py` covers the server.

Open: a save on a real Android phone with the screen off, a real iPhone, a real scanner on the server, and a real film's
speed and size.
