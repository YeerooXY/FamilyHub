# Playing our games with people outside the family

Proposal of 31 December 2026. The owner approved building the site on this PC the same day, and it is [built and tested there](../verification/games-site-2026-12-31/README.md). Putting it online and Discord are not approved yet. The owner asked for a website, or something built into Discord, where other people can play with us and get the games only.

**Both are possible, and one site serves both.** A games site opens in any browser from a link. The same site can be registered with Discord as an "Activity", which opens inside a channel.

## The ways compared

| | What friends do | Limits |
| --- | --- | --- |
| **Link to a games site** | Open the link, type a name, play | None from outside. The link can be posted in Discord too |
| **Activity in Discord** | Start it in a channel; everybody there lands in the same room, with the name and picture they have in Discord | Until Discord has verified it: up to 50 invited testers, only on servers with fewer than 25 members, and each tester changes a setting once. After that no limit |
| **FamilyHub with a guest account** | Install Tailscale and the app, sign in | Strangers reach the server at home, and every page needs a check of what a guest may see |
| **A public address for the server at home** (Tailscale Funnel) | Open a link | The server at home faces the whole internet. How much traffic Tailscale allows is not published |

## Proposal

1. A games site of its own, separate from the server at home. It knows no family accounts, films, music or addresses. The family joins the way friends do, by link or in Discord. The app can get a tile that opens it.
2. The game with the [heroes](three-heroes/README.md) comes first. It was made for playing together, and it is plain JavaScript that asks for nothing outside. It already ran inside another site's page in a test, in Chromium and in WebKit.
3. Then the Activity in Discord, which is the same site plus Discord's sign-in.
4. Later Sudoku, Shapes, Topple and Word Families. They are written in C#. Their rules use nothing of the app, and our tests already show them in ordinary browsers.
5. Wordle stays out. Its word of the day comes from the New York Times, which has had copies of the game taken down. Discord has the official one, and it has the same word on the same day.

## How it works

- **Hosting:** Cloudflare's free plan. The files of the site cost nothing. A small room service passes key presses between the players. The daily allowance is enough for about nine hours of one room with three players who send 20 messages a second each. Beyond it the room service answers with errors until the next day, and nothing is charged.
- **A room** is a random code in the link, or the Activity's own number in Discord. It is forgotten when the last player leaves.
- **Stored about players:** nothing after the room closes. A typed name goes to the others in the room only. There is no open chat, no list of rooms and no search for players.
- **In Discord** everything goes through Discord's own address, so the site may load only its own files. A live line (WebSocket) works, a direct one between players (WebRTC) does not. The secret of the Discord app stays in the room service.

## Missing for it

- The room service at Cloudflare. `games_site/public/room.js` is written to run there unchanged; the part around it is missing.
- A name for the game.
- For Discord's verification, only when everybody should be able to play it: the owner proves their identity to Discord, and the site gets pages with terms and privacy.

## What the owner has to do

1. Say yes to a public site and to its name.
2. Open a free account at Cloudflare and sign in on this PC. Whether it asks for a payment card was not found in its documents.
3. For the Activity: create an app in Discord's developer portal, switch Activities on and enter the address of the site.

Keys are typed into the settings by the owner and never go into this repository.

## Not known yet

- Which settings a friend has to change as a tester. Discord's help pages name Developer Mode and a test mode; they were read through a search only. One try with a friend answers it.
- How the game feels over real distances. In a simulation with up to 230 ms each way, teammates jump no more often than on a fast line.

## Sources

Read on 31 December 2026.

- Discord: [Activities](https://docs.discord.com/developers/activities/overview.md), [building one](https://docs.discord.com/developers/activities/building-an-activity.md), [networking](https://docs.discord.com/developers/activities/development-guides/networking.md), [several players](https://docs.discord.com/developers/activities/development-guides/multiplayer-experience.md), [testers and the 25 members](https://support-dev.discord.com/hc/en-us/articles/21204493235991-How-Can-Users-Discover-and-Play-My-Activity), [verified and unverified](https://support-dev.discord.com/hc/en-us/articles/26576097154199-What-are-Verified-and-Unverified-Activities), [the official Wordle](https://support-apps.discord.com/hc/en-us/articles/31598005086359-Wordle-FAQ)
- Cloudflare: [room service, prices and allowances](https://developers.cloudflare.com/durable-objects/platform/pricing/), [limits](https://developers.cloudflare.com/workers/platform/limits/), [files](https://developers.cloudflare.com/workers/static-assets/billing-and-limitations/)
- [Tailscale Funnel](https://tailscale.com/docs/features/tailscale-funnel)
- [NPR on the takedown notices of the New York Times](https://www.npr.org/2024/03/13/1238142507/cease-desist-new-york-times-wordle-spin-offs)
