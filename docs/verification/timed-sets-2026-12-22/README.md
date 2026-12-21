# Timed sets and the summary's Finish button, 22 December 2026

Concepts: `docs/concepts/timed-sets-2026-12-22/` (A ring, B rising card, C drawing and bar). Built from A, because rests already use that ring.

- Farmer carry and suitcase carry have a weight and seconds (40 s). Jump rope (60 s) and battle ropes (30 s, new exercise) have seconds only. Planks and other holds use the same screen.
- Start, five seconds to get ready, then the ring fills. Beeps mark the start and the planned time, and the clock runs until Stop. The sheet opens with the counted seconds.
- Sets logged in reps before today keep their reps. New ones carry `timed` on the lift entry; reps then hold seconds, up to 600. The server needs this change before the apps.
- Finish rests on the bottom edge of the summary; tiles scroll out of sight above it.

Checked with `tests/fitness_timed.cjs` and `tests/fitness_days.cjs` on Windows Chromium, Mac Safari's engine, Android Chrome and iPhone Safari profiles, all emulated. Remaining: real phones, a real Mac, and how the beeps sound over music.
