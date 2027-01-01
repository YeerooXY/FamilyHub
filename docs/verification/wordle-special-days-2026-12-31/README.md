# Wordle: special days (31 Dec 2026)

An administrator gives a day its own word, with a text and a picture for the page after the puzzle. Until now only the API and the files on the server could do it (`docs/PLAN-2.2.0.md`, section 4). The page keeps the layout that the owner chose for Past words (concept 3, 11 Dec 2026), so there was no new concept to approve.

`Components/WordleSpecialDays.razor` is the page, `Components/WordleSpecial.cs` its data, `wwwroot/wordle-special-days.css` and `.js` the look and the keys, and `music_web/wordgame/special_days.py` the server's part.

## How it behaves

- The entry is in Wordle's menu, for administrators only. The month and the coming special days stand on the left, the chosen day on the right. A phone shows the list first and the day in its place.
- Green is saved, yellow is not saved yet. What is typed stays on the device until it is saved or discarded, also after leaving the page. A picture is sent at once and belongs to the day after Save.
- A word needs five letters. A word that the game does not know may be a name, so the page asks for a second look at the spelling and still saves it.
- Without a text, the dictionary explains the word if it knows it. A day with a word alone has no card about it.
- "Go back to the normal word" can be undone. Days gone by cannot change, and neither can today once somebody has opened its puzzle.

## Faults of the released app that this fixed

- Past words had two back arrows since 29 Dec, on phones one on top of the other. Android Back and the arrow at the top left Wordle instead of closing the page.
- A special day with a text in Hungarian alone never showed it. One with a picture alone said "The meaning is not available yet." An ordinary word chosen for a day lost its dictionary text.
- Retry on Past words lost the focus, and after a phone was turned its list could not be reached.
- A press on the menu, the family list or the help was lost when it came before the script behind them had loaded.

## Checked

| What | How |
| --- | --- |
| Who may read and change a day, wrong pictures, a picture that no day uses, texts left out | `tests/test_special_days.py`, `tests/test_word_explanations.py` |
| The whole path: open, no connection and Retry, arrow keys, fast typing, short and unknown words, typing while the server is slow, a cut line, a picture added, removed and changed, leaving with changes, Undo, a day that somebody has opened, and what the family sees the next day | `tests/wordle_special_days.cjs` with the server's own routes, PC Chromium 1280 x 720, Mac WebKit, Android 360 x 640 and iPhone 13, English and Hungarian |
| Layout: 44 px targets, no sideways scroll, no cut text, the message above Save in sight | The same test; pictures also at 2000 px and on a phone on its side, light and dark |
| The typing cursor in the tiles, a turned phone, reduced motion, the fullest menu | Pictures and measurements in both engines |
| The real Android app with the real server: the word and the text typed on the phone's own keyboard, fast, too long, with digits and a space; Done, Save, Back | An Android 16 emulator. Done left the keyboard open over the word "Saved"; it now closes the keyboard |
| Past words | `tests/wordle_past.cjs`, and Back and Retry in the new test |

All devices were emulated on a Windows PC. Open: a real iPhone, Android phone and Mac. On a phone of 360 x 640 an administrator's fullest menu (eleven entries) scrolls by 60 px; from 360 x 700 it fits.

Pictures: `pc-mac-and-2000`, `phones` (iPhone 13, 360 px), `phone-on-its-side`, `real-android-app`.
