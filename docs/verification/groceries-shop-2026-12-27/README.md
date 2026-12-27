# Groceries: the Shop screen, 27 December 2026

Checked with `tests/grocery_shop.cjs` on emulated Windows Chromium, Mac WebKit, Android Chrome (360 px) and iPhone Safari. Each picture shows, with invented products: the question where someone shops, the shelves, an aisle, a product, a search, the place's window and the list.

- Place: location refused, a town that is not found, nearby shops with distance and total, a town, and back.
- Shelves: three quick presses on + reach the server as one amount; + is black on white; the focus stays on it when - leaves. Another shop shows its own prices and aisles, and is still chosen after a restart. A shop read for the first time fills up while someone looks at it.
- Product: price at each shop, nutrition for 100 ml and the pack; soap has no nutrition line.
- Layout: no sideways scroll, targets of at least 44 px, no cut prices, the bar on top at the lower edge and the last product clear of it.

The same screens were looked at with real products and photos, in English and Hungarian, at 360 x 760, 390 x 664, 750 x 342, 1280 x 720 and 2000 x 1000. Those pictures show brands and are not kept here. The app has one theme outside the games, the dark one.

`groceries`, `grocery_prices`, `grocery_shopping` and `recipes` were rerun. `recipes` failed twice on Mac WebKit (no reason above the editor for a refused link) while the new search field had the same id and class as the recipe search; after renaming it, it passed three times.

## White instead of blue

The owner found the blue "too one-colored and off" and chose white from three rendered styles. Every page and window of Groceries now uses the tokens `--fh-groceries` and `--fh-on-groceries`; the profile pictures and the recipes' own colours stay.

`tests/grocery_colours.cjs` opens 13 pages and windows on the four profiles and fails on any clearly blue text, fill, border or glow, and on any button that looks the same with and without the keyboard's focus (with reduced motion). It found two faults, both fixed: buttons on Groceries pages lost their fill and glow with the focus (since 25 December), and a row under the pointer hid its focus tint.

`recipes` failed once more on Mac WebKit with many suites side by side. After Back, the app moved the focus about a moment later and took it from a field someone was already typing in. It now leaves such a field alone; `grocery_shop` tests it and fails without the change.

Server: `tests/test_grocery_shop.py`, `test_grocery_prices.py`, `test_groceries.py`, `test_recipes.py` and the route inventory. Android compiles; the iOS project was not built.

Open: a real phone's location question, a real Safari, and the wait for a shop nobody has opened before.
