# Access keys, and music asked for by name (31 Dec 2026)

Another program can now play music by name on any device of a person and control it. Each person makes a key for it in Settings, Accounts. The panel follows the look of its neighbours there, so there was no new concept to approve.

The server's part is `music_web/access_keys.py`, `listening/find_music.py` and `listening/play_by_name.py`. The panel is `Components/AccessKeys.razor`; `PlaybackLink.cs` and `MusicSession.PlaybackActivity.cs` keep a computer reachable. The rules for keys stand in `docs/SECURITY_REVIEW.md`.

## How it behaves

- A key belongs to the person who made it and opens only the music routes. It is shown once, the server stores a hash, and a removed key stops working at once. Ten keys per person.
- The list shows each program with the day its key was last used.
- "Play Queen on the kitchen PC" is one request. The search understands small misspellings, "Hello by Bo Kim", playlists, genres and albums, in English and Hungarian. The answer has a sentence a voice assistant can say.
- Without a device, the one that plays is meant, or the only one there is. Otherwise the answer names the devices.
- A PC or Mac now stays in the list of devices while FamilyHub is open behind other windows, so music can be sent to it. It does not show the person as online, it reports every ten seconds instead of five, and it stays quiet on a metered network. Its paused song takes no other device's bar ([record](../device-controls-2026-12-31/README.md)). Phones report only while the app is in front or plays.
- If music that was asked for cannot start, the device says so: "The music you asked for could not start. Ask for it again."

## Found on the way

- When somebody changed shuffle, repeat or the volume on the other device right after it was changed from here, the older choice stayed on this screen for up to twelve seconds (`RemoteControls.cs`).

## Checked

| What | How |
| --- | --- |
| Keys: hash, limits, removed and wrong keys, every route a key must not open, a damaged file | `tests/test_access_keys.py`, `test_security_review.py` |
| Search by name with 13,000 songs, both languages, misspellings | `tests/test_find_music.py` |
| Which device, which songs and in which order, answers in both languages, Listen Together | `tests/test_play_by_name.py`, `test_playback_devices.py` |
| A computer in the background can be reached and puts nobody online; a slow search holds up no press | `tests/test_activity.py`, `test_http_dispatch.py`, `RemoteControlChecks.cs` |
| The panel on the server's own code: no name, a name twice, forty characters, a slow and a failing server, quick double presses, both copy buttons, removing, a key removed elsewhere, an older server; focus after each step | `tests/access_keys.cjs`, PC Chromium 1280 x 720, Mac WebKit, Android 360 x 640 and iPhone 13, English and Hungarian |
| A program with a key and no FamilyHub session plays a song, a playlist and an artist on an app whose window lies behind others, changes volume and shuffle, pauses | The same test |
| The real Android app with the real server: a key made with the phone's own keyboard, copied, used by a program to play a song by name on that phone, listed as used today, removed; Back at each step | An Android 16 emulator. The song started within four seconds. Android's own preview of a copied text showed the key, so it is now marked as secret and only dots stand there (`SecretCopy.cs`) |
| 2000 px and a phone on its side | Pictures: nothing overlaps, no sideways scroll |

All devices were emulated on a Windows PC, without sound. Open: a real PC left in the background for an evening, and after sleep.

Pictures: `pc-and-mac`, `phones`.
