# Wordle: Extra hard in free play (29 Dec 2026)

A switch beside "Play a random word". Every second word is then a rare one that nobody in the family has guessed (9,626 words the original Wordle accepts, without offensive ones); the others come from the whole dictionary, plurals and past tenses included. The star (only words the family hasn't guessed) works together with it. The choice stays per profile on the device.

`tests/game_share.cjs` passes on simulated Windows, Mac, Android and iPhone: the switch keeps the focus, nothing in the row touches or is cut, and the Hungarian names fit at 360 px. Server tests cover the choice of words, the saved result and the word page. Not checked on real phones.
