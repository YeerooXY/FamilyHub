# Heart rate from a watch, after the workout (31 Dec 2026)

A watch that sends no live heart rate can now add it afterwards on Android: its app puts the readings into Health Connect, and FamilyHub fills the workout with them. The live way over Bluetooth worked for the owner with a Garmin in December 2026. Health Connect is one more device in Devices and in the step before a workout, with the cards and notes these screens had, so there was no new concept to approve. The guide for the family is [HEART_RATE.md](../../HEART_RATE.md).

`WatchHeart.cs` finds which workouts lack a heart rate and which readings belong to them. `HealthConnect.cs` asks Android, `HealthUseActivity.cs` is the page Android shows about the use of the data, `FitnessView.Watch.cs` saves what was found, and `FitnessDevices.razor`, `WorkoutHeartStep.razor` and `WorkoutSummary.razor` show it. The server needed no change: it has taken a heart rate with an exercise or a run since 21 December.

## How it behaves

- Nothing is read until the person adds Health Connect and allows heart rate in Android's own dialog. The choice belongs to the person, not to the phone.
- FamilyHub reads heart rate only, only for the time of a workout, and only while the app is open. It writes nothing there.
- The workouts of the last 30 days get theirs at once. After that it looks when Fitness opens, after a workout, in Past workouts, and when the app comes back to the front.
- An exercise counts from its start to its last set, a run for its belt time. Sets typed in afterwards, bike rides and other activities get none.
- When two apps know the same workout, the one with more readings counts. A strap's own line stays, and the watch fills its holes for two days.
- The summary draws the line when it arrives and announces it. It shows only the workout that has just ended.
- After two refusals Android asks no more. The note then says where the switch is, in Android's own words, and the next press opens that page.
- With Health Connect and no strap, the heart rate step before a workout is left out.

## Faults of the released app that this fixed

- The summary of a second workout on one day showed the heart rate of the first.
- After every exercise of a planned workout the app sent a failure report about nothing (`WorkoutView.razor`).
- The server threw away every failure report about food, groceries, phone messages and playback devices, 17 kinds in all, because these areas were missing from its list. `tests/test_app_reports.py` now compares the list with what the app sends.

## Checked

| What | How |
| --- | --- |
| Which workouts, which readings, holes, two apps, readings that come later, entries without times | `WatchHeartChecks.cs` and `HeartRateChecks.cs` in the client core checks |
| Adding it while the search for devices runs, a refusal, no more questions, a dialog that fails or takes long, quick presses, nothing shared yet, an error, Disconnect, the bin, another person on the phone, the step before a workout, the summary before and after the readings come, Past workouts; focus after each step | `tests/fitness_watch.cjs`, PC Chromium 1280 x 720, 640 and 2000 px, Mac WebKit 1280 and 850 px, Android 360 x 640, 412 x 840 and on its side, iPhone 13 and a smaller iPhone and on its side, English and Hungarian. Only Android has Health Connect; the other three show the layout |
| The real Android app with the real server on Android 14 and 16, where a small test app plays the watch: the first start of Health Connect, its dialog, refusals, its settings page, workouts of the last days, a real workout, no network, a stopped server | Emulators, by touch, English and Hungarian |
| Reduced motion | Nothing slides in |

Open: a Garmin or a Galaxy Watch that really shares with Health Connect, and Apple Health, which waits for a test of the permission on the iPhone.

Pictures: `phones`, `other-windows`, `real-android-app`.
