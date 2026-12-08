# Fitness Muscle map, 8 December 2026

## Checked

`dotnet run --project clients/FamilyHub.Client.Core.Tests` passes with 2703 checks. The muscle checks cover:

- Freshness by calendar day, main and helping muscles, suggestions for the owned equipment, and adding to, reordering and removing from the week's plan.
- The drawing: all 25 muscles are drawn, stay inside the body and keep clear of each other. Each has at least the area of a 24 px square to tap on a figure 560 px tall. Each muscle's keyboard button sits on that muscle.

## Not checked yet

The worker could run only the Core tests. These are still open:

- Building the app. The Razor components and the style sheets were proofread, never compiled or rendered.
- `tests/fitness_muscle_map.cjs`, `tests/fitness_app.cjs` and the other Fitness browser tests.
- Screenshots. There are none in this folder until the browser test runs.
- The tighter Fitness home for windows up to 860 px tall. Its fit at 390 x 760 is calculated from the style sheet and needs the browser test.
- Real devices: Android, iPhone and Mac.

## How to finish the check

1. Run `python scripts/export-strings.py`, which writes the new Hungarian texts to `wwwroot/strings.hu.json`. Until then `python scripts/export-strings.py --check` fails.
2. Build the Windows Debug app and the music popup fixture.
3. Run `node tests/fitness_muscle_map.cjs`, then `node tests/fitness_app.cjs`.
4. Inspect the screenshots, then add the rows below to `docs/verification/ux-coverage.md` with the results.

The first browser test uses four emulated profiles: Windows Chromium 1280 x 900, Mac WebKit 850 x 900, Android Chromium 390 x 760 and iPhone WebKit 390 x 760. It saves 12 screenshots per profile here, named `<profile>-<step>.png`:

| Step | Screen |
| --- | --- |
| 01-home | Fitness home with the Muscle map button |
| 02-strength-front, 03-strength-back | Strength, both sides |
| 04-trained-back, 05-trained-front | Last trained, both sides |
| 06-sheet-scored, 07-sheet-added, 10-sheet-untested | The muscle sheet |
| 08-gaps, 09-regions | The lists below the body |
| 11-exercise-card | Muscles worked in an exercise card |
| 12-overall-rank | Overall rank with more than 60% of the body tested |

## Coverage to record

| Screen and states | Layout | Visual | Motion | Focus and keyboard | Accessibility | Wording | States |
| --- | --- | --- | --- | --- | --- | --- | --- |
| Muscle map: both sides, both colourings, gaps, regions, overall rank | never | never | never | never | never | never | never |
| Muscle sheet: scored, untested, added, failed save | never | never | never | never | never | never | never |
| Fitness home with the Muscle map button, normal and short windows | never | never | never | never | never | never | never |
| Lift: today's muscles and the muscles in an exercise card | never | never | never | never | never | never | never |
