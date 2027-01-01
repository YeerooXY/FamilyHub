# Home Assistant

Every device on which you have FamilyHub open appears in Home Assistant as a media player. It shows the song and its cover, and takes play, pause, next, previous, a place in the song, volume, shuffle, repeat and stop. It also plays music by name, so Home Assistant's voice assistant, automations and dashboards can start it.

The integration is in [`custom_components/familyhub_server`](../custom_components/familyhub_server).

## What it needs

- Home Assistant 2025.6 or newer. Asking for music by voice needs 2025.9 in English and 2026.3 in Hungarian.
- A FamilyHub server with access keys, and an app as new as the server on the devices. Players of an older app have no volume, shuffle, repeat and stop.
- A way from Home Assistant to the server, which is reachable over Tailscale only.

## 1. Let Home Assistant reach the server

On Home Assistant OS:

1. Install the **Tailscale** app (called add-on in older versions) and sign in with the family's Tailscale account.
2. Leave its option `userspace_networking` off.
3. In Home Assistant's terminal, run `ha dns options --servers dns://100.100.100.100`. It lets Home Assistant look up names that end in `ts.net`. The documentation of the Tailscale app explains it under "DNS".

Home Assistant in a container with host networking uses the Tailscale connection of its computer.

## 2. Install the integration

Copy the folder `custom_components/familyhub_server` into the folder `custom_components` next to Home Assistant's `configuration.yaml`, and restart Home Assistant.

With HACS: open its menu, choose **Custom repositories**, add `https://github.com/YeerooXY/FamilyHub` with the type **Integration**, download FamilyHub and restart Home Assistant. HACS goes by the releases of the whole project, so it offers an update with every new version of the app. The integration's own number is in its `manifest.json`; without a new number there, the update can be skipped.

## 3. Connect

1. In FamilyHub, open **Settings, Accounts, Access keys** and press **New key**. Name it after the program, for example "Home Assistant".
2. In Home Assistant, open **Settings, Devices & services, Add integration** and choose **FamilyHub**. Samsung's fridge has an integration with nearly the same name, "Samsung Family Hub".
3. Copy the address and the key from FamilyHub's window into the form.

A key belongs to one person. It shows this person's devices and plays this person's playlists. For somebody else's music, that person makes a key and you add the integration once more.

A player has the name of its device. Windows computers often have names like DESKTOP-4F7K2, which are hard to say. Open the device in Home Assistant, press the pencil and give it a name such as "Kitchen PC".

## What you can say

| English | Hungarian |
| --- | --- |
| Play North Atlas on Kitchen PC | Játszd le a következőt North Atlas a konyhai gépen |
| Play the album Night Windows on Kitchen PC | Játszd le a következőt Night Windows a konyhai gépen |
| Play Sunday Cooking on Kitchen PC (a playlist) | Játszd le a következőt Sunday Cooking a konyhai gépen |
| Play some music on Kitchen PC | Játszd le a következőt napi mix a konyhai gépen |
| Pause Kitchen PC | Állítsd meg a konyhai gépet |
| Next track on Kitchen PC | Konyhai gép következő szám |
| Set Kitchen PC volume to 30% | Állítsd a konyhai gép hangerejét 30%-ra |

The sentences are Home Assistant's own, and it answers "Playing media" to every kind of music. In Hungarian, "a következőt" is a fixed part of the sentence, and the name of the device may only take an ending that leaves it unchanged: "a konyhai gépen" works, "a Desk PC-n" does not. "A Desk PC eszközre" works with every name.

A name can be a playlist, an artist, a genre, a song or an album. FamilyHub decides with the same rules as everywhere else: your own playlists first, and of equally good names the one you play most. A song that the library lacks is looked up on YouTube.

## In automations

```yaml
triggers:
  - trigger: state
    entity_id: person.june
    to: home
actions:
  - action: media_player.play_media
    target:
      entity_id: media_player.kitchen_pc
    data:
      media_content_type: playlist
      media_content_id: Sunday cooking
```

`media_content_type` is `playlist`, `artist`, `album`, `track`, `genre`, or `music` when it can be any of them. The Daily mix is `playlist` with the name `Daily mix`.

## Alexa, Google Home and Apple Home

Home Assistant can pass its players on to all three: Apple Home with its **HomeKit Bridge** at home, Alexa and Google Home through Home Assistant Cloud or an address that is reachable from the internet. Whether the family wants either of those is its own decision; FamilyHub itself stays on Tailscale.

They get the controls, but no music by name. For that, make a script in Home Assistant with the action from above, name it "Kitchen music" and pass the script on as well. Then "Alexa, turn on Kitchen music" starts it. FamilyHub has been tested with Home Assistant only, not with these three.

## Good to know

- FamilyHub has to be open on the device. A computer stays reachable while its window is open, also behind other windows. A phone is reachable while FamilyHub is on its screen or plays, and for 15 minutes after it was paused from Home Assistant or another device; an iPhone ends that earlier. Everywhere else the player is "unavailable".
- To open FamilyHub when Windows starts, put its shortcut into the folder that opens with Windows key + R and `shell:startup`.
- An iPhone lets no app set its volume, so its player has none.
- Two devices with the same name share one player, which follows the one that plays. Every iPhone is called "iPhone".
- Music starts at once. Adding to the end of the list is not possible from Home Assistant, and neither is playing its own sounds, such as announcements, on a FamilyHub device.
- Home Assistant asks the server every five seconds, so a press on the device itself shows up here after a moment.
- To disconnect a program, remove its key in FamilyHub. It stops working at once, and Home Assistant asks for a new one.

| The form says | What helps |
| --- | --- |
| FamilyHub does not answer | Home Assistant is not in the Tailscale network yet, or cannot look up the name (step 1) |
| FamilyHub answers here, but it expects another address | Use the address from the window with the key, not the server's number |
| This key does not work | It was removed, or a part of it is missing. Make a new one |

## Checking it

`python -m unittest discover -s tests -p test_home_assistant.py` checks the files. `tests/home_assistant_check.py` runs the integration in a real Home Assistant with simulated devices; its first lines say what to install. It passed with 2025.6.3 and 2026.12.4 on 31 December 2026.
