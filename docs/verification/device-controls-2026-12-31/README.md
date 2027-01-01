# Volume, shuffle, repeat and stop on another device (31 Dec 2026)

Until now another device could be paused, skipped and wound from here. It now takes the volume, shuffle, repeat and stop as well, and it answers at once. The controls went into the bars and into Connect as they are, so there was no new concept to approve.

The server's part is `music_web/listening/playback_devices.py`, `device_controls.py` and `device_queue.py`. In the app, `Services/RemoteControls.cs` holds what was chosen here, `PlaybackBell.cs` keeps the request open that collects a press, and `PlaybackLink.cs` reports this device and follows the other one. The screens are `RemoteNowPlaying.razor`, `AudioOutputPicker.razor`, `VolumeControl.razor` and `VolumeSlider.razor`.

## How it behaves

- On a PC the bar has shuffle and repeat beside the song buttons, and the volume beside "Play here". On a phone they are in Connect, which the line "Playing on ..." opens.
- A press reaches the other device in 0.05 to 0.2 seconds instead of up to five. "Play here" and Connect gain the same.
- A choice shows at once and holds until the other device reports it. If it does not arrive, the control goes back and a message says what to do.
- "Stop" ends the music there. That device keeps its song and its list, and its bar leaves the others until it is used again.
- Pause and Stop also work while the next song still loads there: the song before it falls silent at once.
- The volume of an Android phone is the one its own buttons change (`PhoneVolume.cs`). It has about fifteen steps; the slider here stays where it was put and moves when somebody presses the button there.
- An iPhone lets no app set its volume. There, and on a device with an older app, a control that cannot work is switched off and says why.
- A song that still loads on the other device counts as playing: the button stays on Pause, and the line under the song waits.
- A phone that is paused from another device listens for 15 more minutes, also with its screen off, so Play works from there again. After Stop, after those minutes, and when it was paused on the phone itself, it goes quiet as before. An iPhone goes quiet earlier, because iOS suspends an app soon after its music stops.
- A computer whose window is behind others can be sent music at any time. Its paused song leaves the bars of the other devices with its next check-in, or 15 minutes after another device paused it, and each of them shows its own song again. Home Assistant goes on showing that song and can play it.
- The bar shows another device that plays, or that played last. Two apps in which nothing has played yet each show their own song.
- When somebody changes the same thing on the other device in the same moment, the bar here shows the other device's state after about three seconds.
- A press that the other device never collects is called lost after 12 seconds, or as soon as that device leaves the list. The next press takes the message away.
- The browser player takes the same four changes. It asks every five seconds, so there a press can take that long.

## Faults of the released app that this fixed

- Pause, pressed while the next song was loading, let the song before it play on until the new one was ready. When that next song was missing and got skipped, the music started again by itself. Both happened with the device's own Pause button too.
- When nothing had played in either of two open apps, each showed the other's paused song in its bar, and Play started the music on the other device.
- On a metered network, a paused device was gone from the list for a second or two, about 14 seconds after the pause, and its bar on the other devices went and came back. The wait now counts from the last report (`NextCheckIn` in `MusicSession.PlaybackActivity.cs`).
- While another device played another list, the Queue page showed this device's own list, and when that device left, its place was put onto this device's own song.
- The volume slider jumped back during fast steps. On a Mac the volume counted as a phone's, so it was not kept and Connect had no slider (read in the code, not tried on a Mac).
- The times in the bar hung 3 px below the edge of the window on a PC, and the focus was lost when that bar replaced the idle player bar.
- Messages stood at the very top edge while a phone showed the full player.
- On a phone on its side, Connect was 192 px high and cut off most devices. It now uses the whole height.
- When something else held the file with the listening history for a moment, the end of a song could take the screen down, or the songs still waiting to be sent were lost (`HeldFile.cs`). An update that goes on from what the download in the background left had the same weakness.
- When the connection broke in the middle of an answer, the app took that for a fault of its own and reported it. On Android the report named an error of the phone's ("Exception_WasThrown") instead of the lost connection (`QuietCloseHandler.cs`, and `ReadMeasuredJsonAsync` in `FamilyHubApi.Performance.cs`).
- Eight sign-ins in five minutes locked a profile that has a password, right passwords included, and the app signs in again after a lost connection. On a connection that keeps breaking, an administrator was offline for some minutes. Now only wrong passwords count (`verify_profile_password` in `profile_routes.py`, `RepeatedSignIn` in `tests/test_family_profiles.py`).
- A phone in the background that was paused from another device could not be started from there again. Its pause was not reported either, so the others saw it play for up to 15 seconds more.
- After "next" on another device, the bar said "Paused on ..." with a Play button until the song had loaded there.
- On Android, a request that the app itself had ended was reported as a network failure each time the app left the screen (`EndCancelledAsync` in `FamilyHubApi.cs`).

## Checked

| What | How |
| --- | --- |
| Who may change what, wrong values, older apps, the open request and its limits | `tests/test_device_controls.py`, `test_playback_devices.py`, `test_playback_takeover.py`, `test_http_dispatch.py` |
| Choices that hold, the last value of a slider, choices taken back, pauses of the open request, the held file | `RemoteControlChecks.cs`, `HistoryChecks.cs`, `FitnessChecks.cs` in the client core checks |
| Two real copies of the app against the server's own code: moving the music, all controls by mouse, touch and keys, quick presses, an older app, a slow and a missing server, a device that leaves | `tests/device_controls.cjs`, PC Chromium 1280 x 720, Mac WebKit, Android 360 x 640 and iPhone 13, English and Hungarian |
| A device in a pocket: the pause it still reports, the 15 minutes, a press that nobody collects, a song that still loads | Part `pocket` of `tests/device_controls.cjs` on the same four devices and in both languages, `RemoteControlChecks.cs`, and the player checks in `clients/FamilyHub.Player.Tests` |
| The real Android app twice, with the real server: an Android 16 phone controls an Android 14 phone that lies at its home screen or has its screen off | Emulators. Pause, Play and Next took 0.2 to 0.6 seconds, Stop 1.7, "Play here" 2.2, sending the music back 2.8. The phone keeps awake only until Stop, and neither app reported a failure |
| The volume of an Android phone: between two steps, silent, very quiet, the button on the phone, a phone that refuses | Part `phone` of `tests/device_controls.cjs` on the same four devices and in both languages, `RemoteControlChecks.cs`. Between the two real apps a step took 0.2 to 0.8 seconds, also with the screen of the other phone off, and its own button showed here after 2 |
| Pause, Play and Stop while the next song loads or is missing | `PauseWhileLoadingChecks.cs` in the player checks, `test_device_controls.py`. Between the two real apps, Stop came 0.3, 1, 2 and 3 seconds after Next: silent within 1.2 seconds, and in the 18 seconds after it nothing came back |
| A computer behind other windows: paused from here and played again, paused there, its song leaves the bar here, music is sent to it, it is paused there again | Part `rest` of `tests/device_controls.cjs` on the same four devices and in both languages, `test_device_controls.py`, `RemoteControlChecks.cs` |
| The release build of the real Android app, compiled ahead of time and trimmed | Two emulators (Android 16 and 14), each controlling the other: pause, play, next, shuffle, repeat, volume and Stop with the other phone in front, at its home screen and with its screen off took 0.1 to 1.1 seconds |
| The server restarts while music plays | The same two emulators. The bar is back 4 to 6 seconds later, and Pause and Play from here work at once. In the minute after a pause no device was away from the list |
| A connection that breaks in the middle of the answers, by an end and by a reset | The same two emulators went through all eight apps while the server cut every second answer. The app reconnects by itself, no report blames the app, and it stayed the same process for a quarter of an hour. `Program.cs` in the client core checks |
| The browser player | `tests/music_device_handoff.cjs` |
| Layout at 760, 820 and 2000 px, on two phones on their side and with a long device name; dark only, as the music part has no light theme | Pictures and measurements: nothing overlaps, no sideways scroll, a long name takes two lines |
| Reduced motion, and the app's own effects switched off | Measured: the buttons keep their glow and no longer grow |

All devices were emulated on a Windows PC, without sound. Open: two real devices in one home, a Mac, and an iPhone, where the time it stays reachable after a pause has to be measured.

Pictures: `pc-and-mac`, `phones`, `other-windows`, `phone-volume`, `lost-press` and `real-android-apps`. The last one shows the bar and Connect for a paused phone, the message after a lost press, and the music there and back here.
