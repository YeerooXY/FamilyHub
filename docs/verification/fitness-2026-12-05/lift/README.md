# Workout log verification

`tests/workout_view.cjs` exercises the fixture at `/outage/workout`. It covers a recent exercise, its starting estimate, adjusted weight and reps, warm-up logging and skipping, an adapted next set, automatic stopping, a saved note and offline upload on return.

Set `FITNESS_CAPTURE` to this directory to capture the setup, warm-up, next set, review and saved screens. The script checks widths and touch target containment at 1280 and 2000 px in Windows Chromium and in emulated Mac Safari, Android Chrome and iPhone Safari. It also checks focus on surviving and successor controls, keyboard adjustments, and the reduced-motion preference.

Run status for this assignment is pending Paddock verification. Screenshots, rendered inspection, motion, keyboard behavior, accessibility announcements and save states remain unverified. Physical macOS, Android and iPhone behavior and screen-reader speech need device checks.
