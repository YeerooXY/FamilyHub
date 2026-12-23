# Workout, treadmill setup and run without frames, 23 December 2026

The owner chose workout A, treadmill setup B and the ring for the run, all without a card around the screen (`docs/concepts/workout-treadmill-2026-12-23`).

- Everything sits on black with a 16 to 20 px margin. Only controls have a shape.
- Each value shows once. The time left of the whole run ends a thin line across the top, with one part for each section. The ring counts down the section.
- The setup's graph, zoom and scrubbing are gone; bars show the sections, and tapping one selects it.
- After the owner's review: total time and calories sit under the program name. The section's name opens a sheet with the neighbouring sections, Repeat and Remove. The program's name opens a Programs screen with the list, name, level, Connect, Heart rate target and Beep test; Connect and Heart rate target are screens behind it. The line across the set bars is gone.
- The stretch screen keeps its cards until the owner decides.

Checks: `treadmill_view` on all its profiles including 1920 px, `fitness_app`, `fitness_sessions`, `fitness_timed`, `fitness_days`, `fitness_start` and `fitness_cardio_end` on the four profiles, `fitness_view`, `workout_view`, `fitness_muscle_map`, `fitness_places`. Hungarian: treadmill setup on Android, looked at by eye. All profiles are emulated. A real phone and treadmill are still to be checked.
