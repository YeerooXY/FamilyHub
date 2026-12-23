# Workout, treadmill setup and run without frames, 23 December 2026

The owner chose workout A, treadmill setup B and the ring for the run, all without a card around the screen (`docs/concepts/workout-treadmill-2026-12-23`).

- Everything sits on black with a 16 to 20 px margin. Only controls have a shape.
- Each value shows once. The time left of the whole run ends a thin line across the top, with one part for each section. The ring counts down the section.
- The setup's graph, zoom and scrubbing are gone; bars show the sections, and tapping one selects it.
- After the owner's review: total time and calories sit under the program name. The section's name opens a sheet with the neighbouring sections, Repeat and Remove. The program's name opens the list of programs (concept A in `docs/concepts/treadmill-programs-2026-12-23`): a search over names and people, who made each one, its shape, and the beep test as one of them. The settings icon opens the program's own screen: difficulty 1 to 5, heart rate target and treadmill, with Rename and Remove behind three dots. A section that would need the maximum heart rate stays as it is when the difficulty rises. The line across the set bars is gone.
- The stretch screen keeps its cards until the owner decides.

Checks: `treadmill_view` on all its profiles including 1920 px, `fitness_app`, `fitness_sessions`, `fitness_timed`, `fitness_days`, `fitness_start` and `fitness_cardio_end` on the four profiles, `fitness_view`, `workout_view`, `fitness_muscle_map`, `fitness_places`. Hungarian: treadmill setup on Android, looked at by eye. All profiles are emulated. A real phone and treadmill are still to be checked.

## Heart rate line and totals

The total time and calories sit large above the main button of the setup and the program's screen. Estimated heart rates are gone. A finished run and a finished workout draw the measured heart rate (`HeartChart.razor`, `HeartTrace.cs`) from a strap or watch, or from the treadmill's own sensor when neither is sending. The line is saved with each exercise and run (`bpm_line`: seconds and beats in turn, 0 beats for a gap) and shows again in Past workouts: on the day, on the exercise and under a run in Activities. Results saved earlier keep only their average and highest value. The server must be updated before the apps, because an older server refuses the new field. Checked with `fitness_app`, `fitness_days`, `fitness_view`, `fitness_sessions`, `fitness_cardio_end`, `treadmill_view` and `workout_view` on emulated Windows, Mac, Android and iPhone profiles. The treadmill's own heart rate is not covered by a browser test, and no real strap or treadmill was used.

## Stretch screen

The cool-down has no frames either: the drawing takes the height that is left, with the ring, the name and the side under it. `fitness_app` checks it at the usual size, 390 x 640 and 844 x 390 on emulated Windows, Mac, Android and iPhone profiles. Not in 3.7.0.
