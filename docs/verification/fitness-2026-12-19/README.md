# Fitness: saved sessions, how you feel, other activities (19 December 2026)

`tests/fitness_sessions.cjs` covers this work on Windows Chromium 1280 × 900, Mac WebKit 1280 × 800, Pixel 7 (Android Chromium) 390 × 760 and iPhone 13 (iPhone WebKit) 390 × 760. All four are emulated browser engines, not devices. The Hungarian part runs on a second test host.

## Fixed

| Problem | Now | Check |
| --- | --- | --- |
| A finished exercise was missing from Home, Results, Past workouts and Records until Fitness was reopened. | Every screen shows it at once. | Each screen right after the save and after a reload. |
| Leaving after one of four exercises and returning offered Start workout with nothing ticked. | Home says "1 of 4 exercises done" and Continue workout. Lift ticks the exercise and offers Next exercise. | Same run, also after a reload. |
| With the server down, a plan change looked saved and was gone after reopening. | It stays on the device, says "Saved on this device. It uploads when the server answers." and is sent later. | Changed sets with the server failing, then reopened. |
| Results counted each exercise as a workout and left lifting out of the calories. | It counts training days, and calories include lifting. | Four exercises, a run and a swim on one day are one training day. |
| Save and Later on the weigh-in were below the window. | The chart takes the height that is left and goes away on short windows. | 1280 × 720, 1280 × 900, 1920 × 1080, Mac 1280 × 800, phones upright and on their side. |
| Setup said "First workout on Monday", then Lift made up Monday's workout the same day. | Planned days before the goal's start are not missed days. | Setup today with today off: "Rest day" and nothing to make up. |
| Hungarian showed English exercise names and 42.5. | Hungarian names and 42,5. | Past workouts, Records, Results. |

Smaller ones: push-ups show "12, 10 reps" instead of "0 × 12"; Home and Lift use the same name for the day; day names stay on one line on phones; the slogan on rest days is gone.

## New

- Lift has two choices above the plan. "Under the weather" takes a set off each exercise, about ten percent off the weight and adds rest. "Feeling strong" adds load as before. One excludes the other, and choosing one again returns to the usual plan. A light session never lowers the next weight. When every set beats its numbers, the plan takes its usual step up.
- "Add an activity" on Past workouts and on rest days: cycling, walking, running, swimming, hiking, ball games, yoga or another activity, with day, minutes, effort and optional distance. It counts in Results and can be changed or removed from Past workouts.

## Found by the new suite

- Pressing Enter straight after Escape on the activity sheet did nothing, because the last sheet was still closing. Each opening is now its own sheet.
- Removing an activity left focus on the page area in WebKit. The sheet now hands focus to the screen's title.
- After an exercise was saved, Next and Finish workout stayed unavailable. The workout now draws itself again when the save ends, and the suite waits for both buttons.
- A plan change sent while a refresh was loading could be covered by the server's older copy. `FitnessRefresh.Merge` keeps the newer one (Core check; the browser suite does not reproduce the timing).

## Results

- `fitness_sessions`, `fitness_app`, `fitness_muscle_map`: pass on 4 emulated profiles. `fitness_view`: 5. `treadmill_view`: 6. `workout_view`: 5, three runs in a row.
- Core tests: 31,420 checks pass. Python fitness, file size, strings and style tests: 45 pass.
- `treadmill_view` failed on Mac WebKit at "Resume restores the adjusted speed", with the same timings on the code from before this work. Its clock runs 60 times faster, so the three-minute warm-up ends about when the test presses Pause. The test now compares the last speed sent before the pause with the first one sent after it.
- `workout_view` failed once on Windows because Chromium reports two 44 px buttons as 43.99997 px at some moments while their card slides in. The buttons measure the same on the code from before this work. The test now waits for the animation to end.
- The activity icons were checked at 16, 20 and 24 px (`activity-icons.png`). Screenshots stay on this computer; git ignores them.

Run the Fitness browser suites one after another. Their hosts share one file of unsent changes, so a second host uploads the first one's waiting change to its own test server and "the added sets are there after reopening" fails.

## Still to check

- Real phones, a real Mac and the treadmill. Emulation does not show iOS and macOS font rendering.
- The server needs this version before the app does. An older server refuses the light mark and activities; the app keeps them waiting and sends the rest.
- Steps, past rides and calories from a watch are not read yet. That needs Health Connect on Android and HealthKit on iPhone ([device notes](../../design/fitness-devices-scout.md)).
