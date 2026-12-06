# Cardio program verification

The browser fixture uses simulated treadmill control and a 60× clock. Build the Windows Debug app before building the fixture, which references its compiled Razor components. Run `node tests/cardio_view.cjs` from the checkout with `FITNESS_CAPTURE` set to this directory. The script captures the editor, active run, and result on Chromium at 1280 and 2000 px, desktop WebKit, Android Chromium, and iPhone WebKit. It also captures the load error on desktop and reports viewport overflow.

The scripted checks cover weight lookup, input limits, block edits and focus, profile text, idempotent program saves, deletion, Stop, link loss, and syncing a locally saved result. Core checks exercise completion, manual stop, Stop before startup, safety-key removal, lost links, session disconnects, hardware limits, and retrying an unconfirmed stop.

Checks and screenshot inspection are pending. Physical treadmill behavior, actual macOS and iOS rendering, mobile Bluetooth, and screen-reader speech remain unverified.
