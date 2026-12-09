# Treadmill running verification

The run uses the setup chart and value controls. The solid curves show the elapsed portion of the plan. The dimmed curves show the remainder. The vertical line tracks active time, and scrubbing shows the planned values at the inspected time. The header shows live total distance beside the program name.

| Browser profile | Viewport | Playing | Paused |
| --- | --- | --- | --- |
| Windows Chromium | 1280 × 720 | [Playing](windows-1280x720-playing.png) | [Paused](windows-1280x720-paused.png) |
| Windows Chromium with TV layout | 1920 × 1080 | [Playing](windows-tv-1920x1080-playing.png) | [Paused](windows-tv-1920x1080-paused.png) |
| Desktop Safari profile, WebKit on Windows | 1280 × 720 | [Playing](mac-webkit-1280x720-playing.png) | [Paused](mac-webkit-1280x720-paused.png) |
| Android Chrome, emulated touch and fixture heart-rate strap | 390 × 760 | [Playing](android-chrome-390x760-playing.png) | [Paused](android-chrome-390x760-paused.png) |
| iPhone Safari profile, WebKit on Windows and flat treadmill fixture | 390 × 760 | [Playing](iphone-webkit-390x760-playing.png) | [Paused](iphone-webkit-390x760-paused.png) |

The browser suite passed all five profiles. It measured both window edges, scroll bounds, action alignment and TV arrow focus. The fixture recorded speed and incline steps, pause, resume and stop.

Pause sends the treadmill pause command and excludes held time from the clock, distance and caloric estimate. Resume restores the current section's speed and incline. Back uses the same stop and save flow as End. The physical Bluetooth belt, heart-rate strap, TV remote, macOS and iOS font rendering, and screen-reader speech remain open.

To capture both run states again, set `TREADMILL_RUN_CAPTURE` to this folder and run `node .local/full-run/run.cjs treadmill_view`.
