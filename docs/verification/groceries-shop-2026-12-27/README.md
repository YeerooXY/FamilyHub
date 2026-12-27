# Groceries: the Shop screen, 27 December 2026

Checked with `tests/grocery_shop.cjs` on emulated Windows Chromium, Mac WebKit, Android Chrome (360 px) and iPhone Safari. Each picture shows, with invented products: the question where someone shops, the shelves, an aisle, a product, a search, the place's window and the list.

- Place: location refused, a town that is not found, nearby shops with distance and total, a town, and back.
- Shelves: three quick presses on + reach the server as one amount; + is black on white; the focus stays on it when - leaves. Another shop shows its own prices and aisles, and is still chosen after a restart. A shop read for the first time fills up while someone looks at it.
- Product: price at each shop, nutrition for 100 ml and the pack; soap has no nutrition line.
- Layout: no sideways scroll, targets of at least 44 px, no cut prices, the bar on top at the lower edge and the last product clear of it.

The same screens were looked at with real products and photos, in English and Hungarian, at 360 x 760, 390 x 664, 750 x 342, 1280 x 720 and 2000 x 1000. Those pictures show brands and are not kept here. The app has one theme outside the games, the dark one.

`groceries`, `grocery_prices`, `grocery_shopping` and `recipes` were rerun. `recipes` failed twice on Mac WebKit (no reason above the editor for a refused link) while the new search field had the same id and class as the recipe search; after renaming it, it passed three times.

Server: `tests/test_grocery_shop.py`, `test_grocery_prices.py`, `test_groceries.py`, `test_recipes.py` and the route inventory. Android compiles; the iOS project was not built.

Open: a real phone's location question, a real Safari, and the wait for a shop nobody has opened before.
