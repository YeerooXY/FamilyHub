# The family's week of meals (29 Dec 2026)

Built after the chosen drawing B in `docs/plans/food/week`: one day at a time in the Food app, filling the week, changing a meal, cooking a dish, what to buy. It takes the place of the Week screen in Groceries.

`tests/meal_plan.cjs` passes on simulated Windows Chromium, Mac Safari, Android Chrome at 360 px and iPhone Safari: an empty week, filling with foods left out, the arrows, a suggestion, a dish from the book, a second dish, removing, portions, a dinner eaten again for lunch, slow and failing answers, a meal without another dish, ticks for what is at home, and the way to the shopping list. `tests/test_meal_plan.py` checks the 41 starter recipes (the same dish, shelf, price group and calories in both languages), the filler over many weeks and the routes. Pictures were also looked at in Hungarian, on a phone on its side and at 2000 px.

Found and fixed on the way: plain "cabbage" was priced as red cabbage; eggs and black pepper stood on the wrong shelf of the shopping list; meat with bones counted the bones as food; 31 tablespoons of oil now read 460 ml; the day buttons were under 44 px at 360 px; on wide windows the title stood away from its list; the recipe's picture filled a phone on its side; the short fades ignored the setting for reduced motion.

Every `/api/plan` address needs a signed-in family member, and malformed input is refused (`tests/test_meal_plan.py`, `docs/SECURITY_REVIEW.md`).

The screen has one theme, dark. Not checked on real phones, and the weeks have not been filled with the live prices yet.
