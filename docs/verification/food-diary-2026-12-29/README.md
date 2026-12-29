# Food diary (29 Dec 2026)

A new app on the home screen, built after the chosen drawings in `docs/plans/food`: the day by meals with an empty tile after the foods of each meal, filling a meal, the foods of one place, "Is this right?", correcting a food, all nutrients, and the month.

`tests/food.cjs` passes on simulated Windows Chromium, Mac Safari, Android Chrome at 360 px and iPhone Safari. It covers every button, quick presses, slow and failing answers, a double press on Add, a lookup that fails or finds nothing, plans for tomorrow, the richest and the emptiest day, no goal, no server, the focus after each step, 44 px targets, and nothing past the window's edge. Pictures were also looked at in Hungarian at 360 px, on a phone on its side and at 2000 px.

Found and fixed on the way: day names and numbers followed the device's language instead of the app's; the focus was lost after a failed lookup; the reason behind the arrows at the end of the calendar never showed; "+" on a counted food went up by a half.

The screen has one theme, dark. Not checked on real phones. The real lookup was tried on the server after 3.20.0 with five notes; English and Hungarian names, fries without a vegetable bonus and no letter for creatine came from that.
