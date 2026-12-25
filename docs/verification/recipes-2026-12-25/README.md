# Recipes and the week in Groceries, 25 December 2026

Concept: `docs/plans/groceries/recipes.png` (approved 24 December 2026). All profiles are emulated: Windows Chromium 1280 x 720 and 1280 x 800, Mac WebKit 1280 x 800, Pixel 7, a 360 px Android phone, iPhone 13, a phone on its side (844 x 390) and a 2000 px window.

## Checked

- `node tests/recipes.cjs` on Windows, Mac, Android 360 px and iPhone: recipe book, search without accents, portions pressed quickly, what is at home, where to shop with a shop that has no price and older prices with their date, adding to the list, Back inside Groceries (button, phone's Back, header arrow), a recipe from a link, a link that is already saved, three pages that cannot be read, a slow page while the person goes on, unsaved recipes after leaving and after a restart, pictures, saving, changing, discarding and deleting, and the week with its dinners. Focus is checked after every step, and nothing runs past the window's edge.
- `node tests/groceries.cjs` and `node tests/grocery_prices.cjs` on the four profiles.
- Pictures of 13 states on eight window sizes in English and Hungarian, plus the empty list, empty book and empty week.
- Every button, link and field on an iPhone 13 is at least 44 px in both directions. Tab reaches every control in reading order on Windows.
- The Groceries screen looks the same with the system's light setting.

## Found and repaired while checking

- Letters typed quickly into "Add an item" were lost on Mac and iPhone; letters typed right after Enter were wiped. The next item can now be typed and sent while the last one is on its way.
- The message "3 items added" covered Save in the editor and "Open the list" in the week.
- A discarded recipe showed for a moment on the way back.
- The empty ingredients field was one line high; label gaps in the editor were too wide; a line of text showed under Save.
- "0 Ft" at a shop that has none of the items now reads "No price".
- Focused titles glowed as a box on iPhone.

## Open

Real phones, a real Mac, screen-reader speech, the phone's own photo picker, and reading live recipe pages from inside the app.
