# Leaderboard as a race, 26 December 2026

`node tests/leaderboard.cjs`, and again with `FAMILYHUB_LANGUAGE=hu`. Both pass on six windows: Windows Chromium 1280 x 720, Mac Safari (WebKit), Android 360 x 740, iPhone 13 (WebKit, reduced motion), a phone on its side at 750 x 342, and a television at 1920 x 1080. All are emulated with invented people and scores.

## Checked

- First page, nine boards, thirteen records, four periods: no sideways scroll, no page scroll except on a phone on its side, no cut name or distance, 44 px targets, the crown clear of the score. Five people with a shared first place fit 1280 x 720.
- Equal scores share a place and a crown.
- Person sheet, statistic sheet, period sheet and the online sheet: Escape, close button, downward swipe on phones, and the focus afterwards.
- Arrow keys along the boards and controls, Tab in both directions, television arrows, five quick presses in a row.
- Today's Wordle while others still play, an empty period, missing film details, no server and Retry, a slow answer that arrives late, an old snapshot.
- Screenshots looked at: 360 x 740 in both languages, iPhone, 1280 x 720, 2000 x 1060, 750 x 342, television.

## Found and fixed

- The lane with the focus grew past the edge and the list scrolled sideways.
- The choice sheets ignored the downward swipe, stood half empty on phones and ran past the lower edge on a phone on its side.
- The leader's crown covered the end of the score.

## Open

- A real iPhone, Android phone and Mac.
- Screen reader speech.
- The movement of the bars was not looked at frame by frame.
