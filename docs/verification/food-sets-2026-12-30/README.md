# Foods combined into one (30 Dec 2026)

Built after the chosen drawing C (`docs/plans/food/combine.png`): "Combine" in a meal makes one food of several, with a name. The next time a tap on its tile opens the amounts of its parts, one press each, and adds it. The same amounts open from the day. A part goes down to 0 when it was left out. Changed amounts count for that entry; "Name and usual amounts" changes the food for the family, and "Separate the foods" brings the single foods back.

`tests/food_sets.cjs` passes on simulated Windows Chromium, Mac Safari, Android Chrome at 360 px and iPhone Safari: choosing, a missing and a taken name, the meal's calories before and after, changing the amounts, leaving a part out, adding it again, a failed add that keeps the choice, the usual amounts, separating, and where the focus goes each time. `tests/food.cjs` and `tests/meal_plan.cjs` still pass. `tests/test_food_sets.py` checks the server: another person's entries are refused, an answer that got lost counts once, wrong amounts are refused, a corrected food corrects the sets it is in and leaves past days alone. Pictures were also looked at in Hungarian at 360 px, on a phone on its side, at 2000 px and with a meal of eight foods.

Found and fixed on the way: the glow of a chosen tile drew a band across its four small pictures; rows showed around the pinned button of a long sheet; "0.5 portions" touched its buttons.

In the same change the week of meals keeps waffles and other sweet dishes of the family's own for breakfast and snacks, adds up "milk" and "tej" as one thing to buy, and counts much bread in kilograms (`tests/test_meal_plan.py`).

A week filled on a temporary copy of the live recipes put the waffles at breakfast or as a snack, listed milk, eggs and flour once and asked for 1.7 kg of bread.

The screen has one theme, dark. Not checked on real phones.
