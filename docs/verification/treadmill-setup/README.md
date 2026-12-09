# Treadmill setup verification

The phone stacks the program header, graph, section controls, values, difficulty and primary action. At 900 CSS px the graph moves to the left and the editor sits to the right. The setup reaches both window edges and keeps the Fitness music handle available below Start. The captures use a saved fixture program and show the separate readout labels, four equal section controls, plain step glyphs and five difficulty bars. [Approved phone layout](../../concepts/fitness-pc/calm-phone-2.png), [approved desktop layout](../../concepts/fitness-pc/calm-pc-2.png), [owner sketch](../../concepts/fitness-pc/treadmill-setup-owner-sketch.png).

| Browser profile | Viewport | Capture |
| --- | --- | --- |
| Windows Chromium | 1280 × 720 | [Desktop](windows-1280x720.png) |
| Windows Chromium with TV layout and arrow keys | 1920 × 1080 | [TV](windows-tv-1920x1080.png) |
| macOS Safari profile, WebKit on Windows | 1280 × 720 | [Mac profile](mac-webkit-1280x720.png) |
| Pixel 7 Chrome profile, emulated touch | 390 × 760 | [Android profile](android-chrome-390x760.png) |
| iPhone 13 Safari profile, WebKit on Windows | 390 × 760 | [iPhone profile with heart-rate axis](iphone-webkit-390x760.png) |
| iPhone Safari profile, WebKit on Windows | 412 × 915 | [Larger iPhone profile](iphone-webkit-412x915.png) |
| iPhone Safari profile, WebKit on Windows, Hungarian | 390 × 760 | [Hungarian setup](iphone-webkit-hu-390x760.png) |

## What changed

- `TreadmillView.razor`, `TreadmillView.razor.cs`, `TreadmillLibrary.razor`, `TreadmillSection.razor` and `TreadmillManual.razor` implement the setup, program and section selection, live totals, controls and save-before-start. Saved interval pairs keep their existing repeat semantics. The manual connection and heart-rate target are in the program menu.
- `TreadmillSetupChart.razor`, `treadmill-setup.js`, `treadmill.css` and `area-loader.js` implement the curves, scrub readout, pointer and keyboard navigation. The setup and running screens use the same chart component.
- `TreadmillHeartEstimate.cs`, `TreadmillSession.cs`, `Treadmill.cs` and `CardioRunner.cs` handle the estimate, level and device limits. A device that explicitly reports no incline control gets the heart-rate axis and receives no incline commands. Existing cardio records store run summaries. The setup uses profile age and sex and the existing 70 bpm resting value. The estimate model also accepts measured samples when available to a caller.
- `FitnessView.razor` and `FitnessPlayerHandle.razor` open the music overlay collapsed at setup entry so Start receives pointer input. The English and Hungarian resources include the new labels and their format placeholders.
- `tests/music_rapid_navigation.cjs` now waits for the restored Search frame before reading the frame log. The focus check could finish before that frame, making line 87 flaky. The one-visible-view, focus, overflow and transition-sequence assertions still run.

## Findings and coverage

The December 9 polish groups the desktop editor controls, increases the value text and uses the same radius for the controls, strip and readout. An added strip block grows from its insertion point. Remaining blocks, axis labels and both curves move with the change. Removal reverses the transition, and reduced motion applies the final layout immediately.

The final pass centers each minus, value and plus on one line and gives the two value rows equal shares of the editor height. Difficulty and Save and start sit adjacent, with the same gap as the other editor rows. Edited values, totals, repeat count, difficulty and chart values roll on changes. Reduced motion applies edits immediately.

The shared desktop shell added an 8 px inset even when all scroll measurements passed. The setup now clears it while active. Regression checks measure both edges, the document, main and screen scroll dimensions, Start's pointer hit target, row alignment and the step targets. The old Patterns panel's “Saved patterns appear here for everyone in the family” copy was removed when the list moved into the program dropdown.

The setup now includes the automatic warm-up when checking the runner's time and calorie limits. Previously the setup could offer Start for a program that the runner would reject at those limits.

Browser coverage includes mouse and keyboard scrubbing, Ctrl-wheel zoom, Android pinch, zoomed pan, touch section selection, TV focus navigation, hold and release, interval repeats, save failure and retry, starting a run and devices with and without incline control. Physical Macs, phones, TV remotes, Bluetooth hardware and screen-reader speech remain open.

## Test results

| Check | Result |
| --- | --- |
| Windows app build and local fixture build | Passed with zero errors |
| File sizes and style tokens | 6 passed |
| Client.Core | 2,719 checks passed, including the heart-rate estimate and pause timing |
| English and Hungarian string checks | 2 passed |
| `treadmill_view` | Six browser profiles exercised both screens. Checks included scroll bounds, stepper alignment, rolling digits, and curve and strip motion. |
| `music_rapid_navigation` | 5 browser profiles passed |
| `fitness_view` | 5 browser profiles passed |
| `fitness_app` | 4 browser profiles passed |

The music navigation result is from the earlier setup pass.

To capture setup again, set `TREADMILL_SETUP_CAPTURE` to this folder and run `node .local/full-run/run.cjs treadmill_view`.
