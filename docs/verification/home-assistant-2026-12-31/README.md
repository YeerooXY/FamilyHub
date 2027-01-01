# Home Assistant (31 Dec 2026)

Home Assistant shows every device on which a person has FamilyHub open as a media player, controls it and plays music by name. The guide is `docs/HOME_ASSISTANT.md`, the code is `custom_components/familyhub_server`. All screens are Home Assistant's own; the integration brings the texts of the form, the icon and the names in the music library.

## Checked

`tests/home_assistant_check.py` starts a real Home Assistant and FamilyHub's own code for devices, keys and music by name, and plays the part of the apps. It passed with 2026.12.4 (Python 3.14) and 2025.6.3 (Python 3.13), about a minute each.

| What | Result |
| --- | --- |
| The form: address with spaces, wrong address, wrong key, a key of somebody else, the same person twice, a removed key, another address | Each error stands at its field in English and Hungarian |
| Devices: PC and phone, two iPhones with one name, a device of another person, FamilyHub closed and opened again, a device deleted | One player per name; it keeps its place after a restart of the app |
| Every button, with quick presses one after the other | Each press arrives, the new value shows at once and stays |
| A song that plays for eleven seconds | Home Assistant stores no new state |
| Music by name, by id, from the library, search | Right song each time; a web address or a sound of Home Assistant is refused with a reason |
| The sentences of the guide, with a device renamed in Home Assistant | English and Hungarian, in 2026.12.4 |
| The server gone for a while | The player is unavailable and comes back by itself |

Looked at in Chromium on Windows: 1280 x 860 dark, 390 x 780 light and dark, and 1280 x 800 in Hungarian.

## Open

- The family's own server over Tailscale, real devices, and a voice device in a room.
- Alexa, Google Home and Apple Home. What the guide says about them comes from Home Assistant's code and documentation.
- Installing with HACS, which works once the files are in the public repository.

Pictures: `pc`, `phone`.
