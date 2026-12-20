# Fitness: the week's workouts, plates, summary and Past workouts by day (21 December 2026)

`tests/fitness_days.cjs` covers this work on Windows Chromium 1280 × 900, Mac WebKit 1280 × 800, Pixel 7 (Android Chromium) 390 × 760 and iPhone 13 (iPhone WebKit) 390 × 760. It also checks sideways scroll at 1280 × 720, 1920 × 1080, 360 × 700, 375 × 667 and a phone on its side (750 × 342), and reduced motion. All profiles are emulated browser engines, not devices. `fitness_app`, `fitness_sessions` (including Hungarian), `fitness_view` and `workout_view` pass with the new screens.

The `imported-*` pictures show a real gym log of about 200 exercises loaded into the test host (`.local/gym-import`), in English and in Hungarian at 360 px.

## New

| Item | What it does | Check |
| --- | --- | --- |
| Week's workouts | A row of the week's lift days (Mon Push, Tue Pull). Today is lit, trained days have a tick, and picking one shows its plan. Arrow keys move between them. | Pick, arrow right and left, focus follows. |
| What changed | "Last time Tue 15 Dec" above the plan; each card says "+2.5 kg", "−1 rep", "Same" or "New". | Bench press on Push day after two earlier sessions. |
| Plates | The set dots are plates: height shows less, as planned, more or a record, colour shows the weight (blue warm-up, teal, orange, red, a flame for a record). Tapping a done plate opens the set; Cancel keeps it, Save changes it and the saved exercise. | Correct a set after the exercise; the server has the new reps; focus returns to the plate. |
| Celebration | "Better than planned" never shows together with Next. | Mutation watch over the whole workout. |
| Summary | After Finish: minutes, sets, kg (left out for body-weight days), kcal, each exercise with its plates and change, then the cool-down. | Focus on the title; no sideways scroll. |
| Past workouts | Workouts, Activities and Weigh-ins tabs. One card per day grouped by month; a day opens to its exercises, an exercise to its sets with the plan and RIR, and a set can be corrected. Back returns focus to what was opened. | Three days from a run, a weigh-in and two lift days; the run is under Activities. |
| Record photo | Take a photo (phones) or choose one. | Not run on a phone: the camera needs a real Android or iPhone. |

## Found and fixed while checking

- The picked day's glow was cut into a dark box by the scrolling row. The row's padding now holds the glow.
- A large gap sat between "Last time" and the mood buttons. It is now the usual gap.
- Exercise drawings showed as black boxes inside grey frames in Past workouts and the summary. They blend into the frame now.
- "22.5 × 10" ran out of its tile into "Estimated max". Tiles take their value's width and wrap.
- "Weigh-ins" broke onto two lines on phones. Tab labels stay on one line, also in Hungarian at 360 px.
- The summary showed "0 kg" on body-weight days and left one tile alone on a second line on phones. The kg tile is left out then, and phones show two tiles a row (three when there are three).
- The test assumed today is a push day. It now picks Push itself.

## Still to check

- Real phones and a real Mac, the camera for record photos, and a full workout at the gym.
- The mini player covers the set sheet's Cancel and Save on PC as it covers Set done (the 7 December design: drag it away). The tests press those buttons directly.
