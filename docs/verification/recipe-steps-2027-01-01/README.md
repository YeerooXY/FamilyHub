# Recipes: steps as pictures, a shopping page and sharing (1 January 2027)

The design is direction B, chosen by the owner on 1 January 2027.

- **Recipe**: photo with the name on it, energy, protein, carbs, fat and cost per serving, and the steps as drawings from above. Steps that start at the same minute stand side by side.
- **Shopping list**: a page of its own with a tile for each ingredient. A white tile is at home.
- **Share**: PDF, one tall picture, or text. Phones open their share window; Windows saves to Downloads and copies text.

`music_web/recipe_steps.py` plans the steps. The 41 starter recipes carry their times in the `~` lines of `starter_recipes.txt`. For the family's own recipes the language model is asked once for each recipe and each change; it names sentences and ingredients only by number. Without an answer the steps are numbered and the places are read from the words. `RecipeArt.cs` draws, `recipe-share.js` makes the files.

## Checked

| What | Result |
| --- | --- |
| `tests/recipes.cjs`, `groceries.cjs`, `grocery_prices.cjs`, `grocery_colours.cjs`, `meal_plan.cjs`, `food.cjs`, `food_sets.cjs` on Windows Chromium, Mac WebKit, Android Chrome and iPhone Safari (emulated) | pass; `grocery_prices.cjs` stopped once after a reload while another test ran and passed on all four when repeated |
| `test_recipe_steps`, `test_recipes`, `test_groceries`, `test_food`, `test_meal_plan`, `test_ai_service`, `test_style_tokens`, core tests | pass |
| Sideways scroll at 360, 390, 1280 and 2000 px and on an iPhone on its side; Hungarian at 360 px, on its side and at 2000 px | none |
| Keyboard: opening, sharing by Enter and Space, Escape, a failed share, back to what was opened | in `recipes.cjs` |
| PDF structure, pages, and the pages looked at from Chromium and WebKit | pass |

## Still open

- The real language model has not timed a recipe yet; tests use a stand-in.
- Real phones: the share window, and printing the PDF.
- The words in the PDF are part of the picture, so they cannot be selected.
