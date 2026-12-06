# Fitness 2.8.0 verification, 5 Dec 2026

Emulated checks (Playwright on the fixture host): Windows Chromium 1280 and 2000, Mac Safari engine 850, Android Chrome (Pixel 7) and iPhone Safari engine (iPhone 13). Screenshots were inspected for overflow and layout.

- `page/`: the Fitness page with the treadmill card, beep test, workout log and cardio programs (`tests/fitness_view.cjs`).
- `lift/`: workout logging, warm-ups, reactive next set, history (`tests/workout_view.cjs`).
- `cardio/`: program builder, profile chart, run and result (`tests/cardio_view.cjs`).

Findings fixed in this pass:
- Three screens on one page shared the "Try again" label; the workout and cardio lists now say "Reload workouts" and "Reload programs".
- Touch profiles in the browser tests use a tap; a mouse click in the emulated iPhone engine did not reach the confirm button of the delete dialog (a dispatched click did). Check the delete confirmation on a real iPhone.
- Browser tests wait for the redraw and the focus move before the next key press (Blazor Server in the fixture redraws about a second after an action).

Not verified: real Bluetooth link to the treadmill, real iPhone and Mac Safari rendering, Android device behaviour.
