# Music goes on after a list, and a chosen order stays, 24 December 2026

**After the last song.** Playing a song from Recently played queues the songs after it. The owner started near the end, and the
music stopped after the sixth and last one: only radios were given new songs. Every list now goes on.

- With three songs left, similar songs join, found from the list's last songs. They stand under "Similar songs" in the
  queue and count as the app's choice in the listening history.
- The list's own songs come first, also with shuffle. When the list repeats, starts over or goes back to its own order, the
  similar songs leave, unless one is playing.
- When the similar songs are still on their way, the first one starts as soon as it is there. Next on the last song waits the same
  way. Play, pause, a seek or ten minutes of silence end the wait, on this device and from another one.
- A playlist that is still being prepared finishes joining first. A recording that someone only checks ends where it ends. Without
  a connection the list ends as before.

**Orders.** The order chosen in a playlist belongs to that playlist. The orders of the playlists and of the albums stay too. They are kept
per profile on each device, next to the pins, and survive leaving, other lists and a restart. "Reset playlist filters" leaves them
alone. A third press on a column brings back the playlist's own order, and "Add to queue" follows the order on screen.

**Also.** The playing song's cover shows no blue sliver at its side in lists. The bottom row on phones says "Listák" in Hungarian; "Lejátszási
listák" wrapped and ran past the window. A song's "by" reads "előadó" again in Hungarian. Windows error reports carry the app's version. A film the owner
downloads from nCore keeps who asked for it.

## Checks

| Check | Result |
| --- | --- |
| `tests/music_list_end.cjs`: Windows Chromium 1280, Mac WebKit, Pixel 7, iPhone 13; Hungarian on both phones | Passed |
| `tests/music_playlist_order.cjs`: the same four profiles; Hungarian on Windows and both phones | Passed |
| `clients/FamilyHub.Player.Tests` (new `ListEndChecks.cs`) and `clients/FamilyHub.Client.Core.Tests` | Passed |
| Playlists, albums, artists, radio, quick play, queue, player bar, another device's bar, Home, search and import browser tests | Passed |
| `tests/localization.cjs`, style, file size and string checks | Passed |

All phones and the Mac are emulated with Playwright. Real phones and a real Mac remain. `music_saved_state`, `music_edge_review`, `music_device_handoff`
and `music_search_flow` test the web player with files that are not in this checkout, so they could not run; the web player did not change.
