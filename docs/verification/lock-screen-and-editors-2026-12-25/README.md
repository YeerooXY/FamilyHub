# iPhone lock screen, Wordle's tiles and Who can edit, 25 December 2026

Reported by the owner on 25 December 2026.

## What changed

- **iPhone lock screen, Control Center and headset buttons.** They stayed on the last song without its time. The player library wrote its own player's song to the lock screen at every change of source, also when the player of the last song was emptied after a song change. `NowPlayingControls.cs` is now the only writer: title, artist, album, picture, length and time, with Previous, Play/Pause, Next and the time bar. `LocalAudioHandler.cs` switches the library's own writer off.
- **Wordle.** The finished word turned its tiles again when Next word was pressed, when Past words was closed and when the same free-play word came twice. A finished board now stays still. Today's word, still being saved, no longer replaces a shared word opened meanwhile.
- **Who can edit** uses the rows of Add to playlist: picture, name and a round tick on one large button, and one Done.
- **Playlist and album cards** are always drawn completely. On a phone on its side the list jumped after a fast scroll, and a tap could open the neighbour.

## Checked

- `dotnet run --project clients/FamilyHub.Player.Tests`: `LockScreenChecks.cs` runs the real iPhone file against stand-ins for Apple's classes and the library's writes: a song change while locked, preparing the next song, emptying the last player, a late picture, every button, a Listen Together guest and an empty queue.
- The iPhone and Android apps compile with the change.
- `node tests/wordle_replay.cjs` (new, normal motion) and the other Wordle tests on Pixel 7 and iPhone 13, emulated.
- `node tests/playlist_access.cjs` on Windows Chromium, Mac WebKit, Pixel 7, 360 px, 740 x 360 and iPhone 13, emulated, with a family of twelve and a very long name. Also at 360 x 640, 1280 x 720 and 2000 x 1100, and in Hungarian. Focus stays on the row and returns to the button that opened the window.

## Open

The lock screen on a real iPhone: song change while locked, picture, buttons, time bar, and a call or a film in between.
