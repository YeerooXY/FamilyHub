# Music by voice, and from other programs

"Play North Atlas on the kitchen PC" is one request to the FamilyHub server. Any program that can send it plays music on your devices, controls them, and gets a sentence back that it can read aloud.

| You speak to | How |
| --- | --- |
| Siri on an iPhone, iPad or Mac | A shortcut, below |
| Home Assistant's own assistant, also on Android phones | [Home Assistant](HOME_ASSISTANT.md) |
| Alexa, Google Home, Siri in Apple Home | A script in Home Assistant, see [there](HOME_ASSISTANT.md#alexa-google-home-and-apple-home) |
| Gemini or Google Assistant on an Android phone | Not possible for music by name, see below |

FamilyHub has to be open on the device that plays: on a computer its window may lie behind others, on a phone it is on the screen, plays already, or was paused from elsewhere less than 15 minutes ago.

## The access key

In FamilyHub, open **Settings, Accounts, Access keys** and press **New key**. Give it the name of the program. The window shows the key once, together with the address of the server. A key belongs to one person, plays this person's music on this person's devices, and opens nothing else. Remove it there to end the program's access.

## Siri

Make the key on the iPhone, so that you can copy it. Tailscale has to be on when you use the shortcut.

1. Open **Shortcuts**, press **+** and name the shortcut "FamilyHub music". The name is what you say to Siri.
2. Add **Ask for Input** with the question "What should play?".
3. Add **Get Contents of URL** with the address of the server followed by `/api/playback/play`, for example `https://familyhub.example.ts.net:8444/api/playback/play`. Open its details:
   - Method: `POST`
   - Header `Authorization` with the text `Bearer`, a space, and the key
   - Header `Accept-Language` with `en` or `hu`, the language of the answers
   - Request Body: `JSON`, with the text field `query` set to **Provided Input**, and the text field `device` set to the name of the device, for example `Kitchen PC`
4. Add **Get Dictionary Value** for the key `message`.
5. Add **Speak Text** with that value.

"Hey Siri, FamilyHub music." "What should play?" "North Atlas." "Playing North Atlas on Kitchen PC."

Without the field `device`, the device that plays already is meant, or the only one on which FamilyHub is open. For a button that always plays the same, leave step 2 out and write the name into `query`. If something is wrong, Siri reads the reason.

## Android

Gemini passes music requests only to the services that Google has chosen, and Google Assistant only to apps from the Play Store. A private app cannot add itself to either. Two ways around it:

- Make the Home Assistant app the phone's assistant (Android's settings, Default apps, Digital assistant app). It understands the sentences in [Home Assistant](HOME_ASSISTANT.md#what-you-can-say).
- Pass a Home Assistant script such as "Kitchen music" on to Google Home and say "Hey Google, activate Kitchen music".

## The requests

Every request carries the header `Authorization: Bearer <key>`. `Accept-Language: hu` asks for answers in Hungarian. A refusal has a status of 400 or more, and its reason in `message`.

| Request | What it does |
| --- | --- |
| `POST /api/playback/play` | Plays `query`, or the `id` of a result. Optional: `type` (`song`, `artist`, `album`, `playlist`, `genre`), `artist`, `device` (name or id), `shuffle` (true or false). Without `query` the device goes on with its song or starts the Daily mix |
| `GET /api/playback/find?query=…` | What a name can mean, the best first. Optional: `type`, `artist`, `limit`. With `type` alone, everything of that kind |
| `GET /api/playback/devices` | Your devices: `id`, `name`, `kind`, `playing`, `track`, `position`, `duration`, `volume`, `shuffle`, `repeat_mode`, and in `accepts` which settings they take |
| `POST /api/playback/control` | `to` (id of the device) and `action`: `play`, `pause`, `next`, `previous`, `stop`, `seek` with `position` in seconds, `volume` with `value` from 0 to 1, `shuffle` with `value` true or false, `repeat` with `value` `off`, `all` or `one` |
| `GET /api/playback/devices/<id>/queue` | The list this device plays |
| `GET /api/playback/handoff/<id>` | Whether the music of a `play` request has started. The id is in its answer |
| `GET /api/artwork/<song id>` | The cover of a song |
| `GET /api/access-keys/mine` | Whose key this is |

```sh
curl https://familyhub.example.ts.net:8444/api/playback/play \
  -H "Authorization: Bearer $FAMILYHUB_KEY" -H "Content-Type: application/json" \
  -d '{"query": "sunday cooking", "type": "playlist", "device": "Kitchen PC"}'
```

`play` is limited to 30 requests a minute and `find` to 60. A song that the library lacks is looked up on YouTube first, which takes a few seconds.
