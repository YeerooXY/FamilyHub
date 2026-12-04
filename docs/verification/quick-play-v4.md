# Quick play v4 verification (4 December 2026)

Screen: one artists board (chosen tray on the left, other artists on the right), mode switch (From my taste / Customize),
toggles (New songs, New artists, Only these artists), new-song odds slider per batch, up to four batches, two-column queue
with batch-coloured avatars, Make playlist, endless queue. Genres, languages and eras are gone from the screen and the request.

Concepts: `docs/concepts/quick-play/v4-*.png`, `v5-*.png`, `v6-*.png` (chosen direction: v6-j with v6-i's single control line).

Checked with `QUICKPLAY_ORIGIN=<fixture host> node tests/music_quick_play.cjs` (fixture `tests/fixtures/music-popup-host`):
- Profiles, all emulated: Chromium 1280 and 1920 and 2000 wide, WebKit 1440 (Mac Safari engine), Pixel 7 Chromium,
  iPhone 13 WebKit, 360 px phone. Real macOS, iOS and Android devices are still to be checked.
- Automatic mode plays at once, no genre chips, board spans the window, no sideways page scroll in any profile.
- Header search stays on this screen (Enter does not leave it, Escape clears it).
- Choosing an artist switches to Customize and focus lands on the chosen artist in the tray.
- Only these disables New artists; New songs off disables the slider and states why.
- Two batches send `batches`; avatar rings differ per batch; Make playlist sends `add_source_ids`.
- Play, then Next until the queue runs low: the app asks for more songs with the played ids excluded.
- Server: `tests/test_quick_play_taste.py` (stray genre tag, only_picked, batches, validation) and
  `tests/test_native_music_api.py` (`add_source_ids`). Windows and Android builds, Client.Core and Player tests pass.

Screenshots: `docs/verification/quickplay-v4-{pc-1280,mac-1440,pixel7,iphone13}-{auto,batches}.png`.
