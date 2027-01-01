# The games site, on this PC (31 Dec 2026)

Heroes for several people over a link. Built and tested on one Windows PC. Nothing is online.

## Checked

| What | Result |
| --- | --- |
| All 35 stored solutions, every hero on a device of its own, 15 to 215 ms each way | Every map ends as proven; 2.2 messages a second from each device |
| 121 rooms with random presses, delays up to 460 ms, breaks, swaps, pauses, resets | Everybody had the same game in the end |
| Manners of a room, and 20,000 senseless messages | Passed |
| Three people in browsers: joining by link and code, doubled names, wrong code, swapping, pause, reset, undo, leaving, another host, result, removing | Chromium and WebKit |
| Broken line, loading again, Back, host gone, server gone | Chromium and WebKit |
| Two people with 90 to 130 ms each way | Your own hero moves at once; both screens agree |
| Thumbs: two fingers, sliding from one button to the next | Chromium and WebKit, emulated |
| In a frame of another site, with a policy that allows its own address only | Chromium and WebKit; nothing is loaded from elsewhere |
| Every window with one and with twelve people, English and Hungarian | 240 pictures from seven profiles, checked by program for sideways scroll, cut or touching parts, contrast of 4.5, 44 px for touch and equal labels; about 40 of them looked at |
| Time between pictures, five heroes, 1280 x 720 | Chromium 16.7 ms, WebKit 15.0 ms |

## Found and repaired

- A tap on a button took the focus off the map in Safari's engine.
- Selected hero cards had text with a contrast of 3.8.
- With twelve people the player list pushed its buttons off an upright phone.
- At 360 px the thumb buttons were 12 px too wide, and in a narrow PC window the bar lay over itself.
- With 150 to 230 ms each way, teammates jumped 28 times a minute. They glide now.

## Safety and privacy

- Kept: names and presses, in memory, until ten minutes after the last person is gone. No accounts, cookies, statistics, chat or list of rooms. The browser remembers name, language and team size.
- Names are cut to 16 characters and only ever shown as text.
- The server refuses rooms from other websites, unknown files, large messages and more than about 90 messages a second. A line that stops answering is dropped after 15 to 20 seconds.
- Accepted: somebody who changes the page can spoil the game in a room whose code they know. Other rooms are out of reach.
- Before it goes online: limits for each visitor, HTTPS, and pages with terms and privacy if Discord should list it.

## Remaining

- Real phones, a real Mac and a real gamepad. The profiles above were emulated.
- Real distances over the internet.
- Sounds, and whether it is fun.
