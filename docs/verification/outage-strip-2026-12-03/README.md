# Outage strip, 3 Dec 2026

A server outage that covers a whole screen shows a 32 px strip fixed to the bottom edge, above the player and navigation. It overlays the page and never pushes content. It names the problem, counts down to the next try and has a Retry button (24 px visible, 44 px touch target; 60 px on television width). After recovery the strip stays about 1.8 s as "Back online" (1.2 s with reduced motion), then goes. On phones the countdown text moves to the screen-reader live region. Cards inside a panel (section, dialog, form) keep the inline card, because they describe one part of a screen.

Checked with `node tests/outage_states.cjs`: Windows Chromium 1280, Mac WebKit, Pixel 7 Chromium and iPhone 13 WebKit, all emulated, at widths 320 to 2000. It asserts the strip height, fixed position, touch target, entry animation, reduced-motion and effects-off behaviour, and the Back online flash on server work.

Not verified: dimming of the last known data (the fixture screens have no content behind the strip), real macOS/iOS rendering, real devices.
