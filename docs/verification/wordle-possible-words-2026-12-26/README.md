# Wordle: possible words, a new badge rule and Past words, 26 December 2026

Asked for by the owner on 26 December 2026.

## What changed

- **Possible words.** A badge now also lists words: before the winning guess the ones it was picked from (only when there was more than one), after any other guess the ones still left. Up to twelve stand under the meaning, more open in a window with common and rare words, more than 240 go by letter. The page about the word has the same list. Family boards and Past words have it too.
- **Brilliant.** A guess that cuts 20 or more words down to one is Brilliant, on the device and on the server (`WordleGrades.cs`, `wordle_rules.py`, shared examples in `tests/fixtures/wordle-grades.json`). A guess with all five letters in the wrong places stays Unlucky. On 209 finished games it changes 18 of 712 guesses.
- **Past words** scrolls on low windows. The page had no set height, and its lists swallowed the swipe.

## Checked (emulated)

- `node tests/wordle_possible.cjs` (new): 1280 x 720, 2000 x 1200, Mac WebKit, 360 x 640, iPhone 13 upright and on its side, both themes, and Hungarian at 360 px. Lists of 1, 154 and 9,151 words; the longest opens in 0.4 s on a phone slowed six times. Focus returns to the badge or button after Escape and Close.
- `node tests/wordle_past.cjs` now swipes in a window 420 px high until the last board is in sight.
- `wordle_badges`, `wordle_words`, `wordle_partial_reveal` pass. `tests/test_wordle_grades.py` passes.
- A detector for boxes that swallow swipes, first proven on the old Past words, ran inside the tests of search, playlists, workouts and the start of Fitness at 360 x 600, and of music, films, series, files, groceries, the treadmill, Settings and the server page at their usual sizes. It found one more: in Settings with the Server page open on a wide window, the wheel did nothing over the list of sections. Fixed in `app-native-2.css`.

## Open

- A real Android phone and a real iPhone.
- `clients/FamilyHub.Client.Core.Tests`: the limit of 400 ms for ranking 6,000 songs fails most runs on this computer (409 to 541 ms), before this change as well. One full run passed.
- `tests/server_dashboard.cjs` stops at its last step (a button named Server on the music screen), and `tests/settings_shell.cjs` sometimes waits in vain for the title Home on WebKit. Both do the same without these changes.
