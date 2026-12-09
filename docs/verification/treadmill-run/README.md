# Treadmill running verification

The run uses the setup chart and value controls. The solid curves show the elapsed portion of the graph and the dimmed curves show the remainder. The active section uses the live speed and incline. Both curve layers ease after adjustments and settle back to the program when the next section takes over. The vertical line tracks elapsed time, and scrubbing shows the section name and values at the inspected time. Short warm-up blocks use W in English and B in Hungarian, with the full name available to assistive technology.

The phone header places Total distance, Time left and Calories in three equal columns below the program name. PC and TV give every right-hand metric an equal-height row, including heart rate when connected. Each stepper stays on one line and the countdown card centers its content. Live metrics roll and countdowns tick directly. Reduced motion applies all changes immediately.

| Browser profile | Viewport | Playing | Paused |
| --- | --- | --- | --- |
| Windows Chromium | 1280 × 720 | [Playing](windows-1280x720-playing.png) | [Paused](windows-1280x720-paused.png) |
| Windows Chromium with TV layout | 1920 × 1080 | [Playing](windows-tv-1920x1080-playing.png) | [Paused](windows-tv-1920x1080-paused.png) |
| Desktop Safari profile, WebKit on Windows | 1280 × 720 | [Playing](mac-webkit-1280x720-playing.png) | [Paused](mac-webkit-1280x720-paused.png) |
| Android Chrome, emulated touch and fixture heart-rate strap | 390 × 760 | [Playing](android-chrome-390x760-playing.png) | [Paused](android-chrome-390x760-paused.png) |
| iPhone Safari profile, WebKit on Windows and flat treadmill fixture | 390 × 760 | [Playing](iphone-webkit-390x760-playing.png) | [Paused](iphone-webkit-390x760-paused.png) |
| iPhone Safari profile, WebKit on Windows and flat treadmill fixture | 412 × 915 | [Playing](iphone-webkit-412x915-playing.png) | [Paused](iphone-webkit-412x915-paused.png) |

The browser suite measured both window edges, document and screen scroll bounds, step and action alignment, equal desktop row heights and TV arrow focus on six profiles. It checked the solid and dimmed curve layers during speed and incline steps, including reduced motion, and confirmed that the graph settled after the automatic section handoff. The fixture recorded speed and incline commands, pause, resume and stop.

A separate Hungarian iPhone profile at 390 × 760 verified the three totals, decimal commas, the B initial and the full warm-up name in the strip's accessible label and scrub readout. [Hungarian paused run](iphone-webkit-hu-390x760-paused.png).

Pause sends the treadmill pause command and excludes held time from the clock, distance and caloric estimate. Resume restores the current section's speed and incline. Back uses the same stop and save flow as End. The physical Bluetooth belt, heart-rate strap, TV remote, macOS and iOS font rendering, and screen-reader speech remain open.

To capture both run states again, set `TREADMILL_RUN_CAPTURE` to this folder and run `node .local/full-run/run.cjs treadmill_view`.
