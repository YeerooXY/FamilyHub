# The next release (draft, 31 Dec 2026)

Everything here is built on top of 3.23.1. The [roadmap](../ROADMAP.md) links the record of each part, and [open findings](open-findings-2026-12-31.md) lists the older faults that were left alone.

## New

- **Films together.** Two or more people watch the same film or series in step, each on their own device. The pill at the top shows who is there and takes invitations, a break and short chat messages.
- **After a shared film.** When the credits roll, everybody can give hearts, choose what comes next or end the session.
- **Special days in Wordle.** An administrator chooses the word of a day, its text and its picture, from the menu of Wordle.
- **Music on another device.** Volume, shuffle, repeat and stop work from here too, and a press arrives in about a second or less.
- **Music by name.** A Siri shortcut or another program asks for a song, an artist or a playlist and names the device that plays it. Settings, Accounts makes the access key it needs. [Guide](../VOICE.md).
- **Home Assistant.** Every device with FamilyHub is a media player there. [Guide](../HOME_ASSISTANT.md).
- **Heart rate from a watch.** Android phones add it to a finished workout through Health Connect. [Guide](../HEART_RATE.md).

## Repaired

Music
- Pause during the loading of the next song silences the old one at once, and a missing song that is skipped no longer starts the music again.
- Two open apps in which nothing has played yet show their own song each. Before, Play could start the music on the other device.
- A phone that was paused from another device can be started again from there for 15 minutes.
- After "next" on another device the bar no longer says "Paused on ..." while the song loads, and it no longer vanishes for a second on mobile data.
- The Queue page shows the list of the device that plays.
- A computer with FamilyHub behind other windows stays in the list of devices.
- The volume slider no longer jumps back, Connect uses the whole height of a phone on its side, and messages keep clear of the top edge in the full player.
- A file that another program holds for a moment no longer costs songs of the listening history, results of workouts and games, or an update.

Connection
- When the connection breaks in the middle of an answer, the app reconnects by itself. Before, it said "Server unavailable".
- Only wrong passwords count against the limit for signing in. Before, an administrator on a weak connection could be locked out for some minutes.
- The server keeps failure reports about groceries, food, phone messages and playback devices. It had thrown all of them away. Two kinds of false reports are gone.

Movies
- On phones the back arrow is level with the search field, the three dots on a card stand in the middle of their circle, and the row of dots under Play is centred.

Wordle
- A tap on the menu, the family list or the help counts from the first moment.
- Past words has one back arrow again, Android's Back returns to the game, and the list can be reached after the phone was turned.
- The text of a special day shows when only the Hungarian one exists, and a normal word keeps its dictionary text.

Fitness
- The summary of a second workout on one day shows its own heart rate.

## Chosen along the way

These follow no earlier decision of the owner and are easy to change.

- Films: the pill has the + for invitations; break and chat appear once somebody else is there. After a jump or a break everybody starts at the same moment. Without the server the film goes on alone after 8 seconds. Skipping intros by itself is off while others watch, and so is the next episode. A restart of the server ends the session.
- Hearts: one to five for each person, saved at once, shown as the family's average on the page of the title. Episodes count for their series. They can be changed, not removed.
- Special days: today and later days only. Green is saved, yellow is not saved yet. What is left out comes from the dictionary.
- Other devices: an iPhone keeps its volume to its own buttons, because iOS allows nothing else. A device with an older app shows these controls switched off and says why.
- Access keys: up to ten for each person. A key opens music and nothing else, is shown once and can be removed at any time.
- Music by name looks through the person's own playlists, artists, shared playlists, genres, songs and albums, in that order. Ties go to what the person plays most.
- Health Connect: asked for by the person, read only while the app is open and only for the times of workouts. The average, the highest value and the line are kept, and only that person sees them.

## Order and first tries

1. The server goes first. It needs no new settings. 3.23.1 keeps working with it: the server tests of that version pass, apart from the new parts. That app itself has not run against the new server yet.
2. The code of the Home Assistant part has to be in the public repository before HACS can install it. Until then the folder is copied by hand.
3. All checks ran on emulated devices and on the real Android app in two emulators. On real ones, try first: a film on two devices in one room, an iPhone with a shared film, the Siri shortcut, a watch that shares with Health Connect, and FamilyHub left open on a PC for an evening.
