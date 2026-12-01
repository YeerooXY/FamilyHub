# Quick play rework: brief

Owner-approved design: `docs/concepts/quick-play/final-desktop.png` (desktop) and `docs/concepts/quick-play/final-phone.png` (phone; ignore the phone frame, and read its bottom sheet as a drawer that opens above the Play button). Open both images and follow them: they show one artists row, one songs row, a plus button pinned at the right end of each row, the bottom control row with two switches, the percent slider and the preview bar of cells, the live queue on the right, and star badges on new songs. The images are text-free concepts: all text is live, translated text. Reproduce the composition, spacing and behaviour, not the artwork. The earlier images (`idea-1-taste-shelves.png`, `phone-idea-3.png`, with a third shelf and start tiles) are superseded: do not follow them.

In your first report, describe in one sentence what each image shows, so the owner knows you could see them. If you cannot open an image, say so and work from the written layout below.

## What the owner asked for

User in control, and still a quick start. Press Play at once and get songs from the listener's own taste; change anything and the list on the right updates smoothly.

Desktop, fills the whole window:
- Left two thirds, two shelves:
  1. **Artists**: one row of round artist portraits from the listener's history. Tapping includes or leaves out an artist (included: amber ring; left out: dimmed). The row scrolls to the right; the round plus button at the end stays visible while the row scrolls (sticky at the right edge) and opens an artist search.
  2. **Songs**: one row of square covers of songs the listener plays most (reference tracks). Included ones show an amber check. The row scrolls; a plus button stays visible on the right and opens a song search to add a reference track.
  New-to-you songs and artists appear inside these two rows and in the queue, marked with the small amber star badge (there is no third shelf).
- Bottom row under the shelves: two switches (New artists, New songs) and a percentage slider for the share of new songs, with the live percent shown as text next to the slider; above the slider a thin segmented bar: amber cells are new songs, grey cells are known songs, for the first songs of the queue. The bar is decoration for sighted users; the percent and the counts are the accessible values.
- Right third: the live queue: a large white Play button and a shuffle button, then the songs (cover, title, artist, small artist avatar, amber star badge on new songs). Count of songs shown as a polite live region ("N songs").
Phone: one column. Artists row, songs row (both scroll horizontally like the Movies shelves, with the plus pinned), new-to-you row, switches and slider, then the list as a bottom sheet (drag handle, closes with a downward swipe, 44 px or larger targets) above a full-width Play button anchored to the bottom edge above the navigation bar, safe-area aware.
Television width (1920 px CSS): larger type, 60 px targets, 4 px focus ring, arrow keys move between shelves and items.
The old genre, language and era chips and the "Songs not on the server yet" switch move into a "More filters" button that opens a sheet with the existing controls (do not delete them; reuse the existing components).

## The rule that keeps picks and filler consistent

The owner's worry: picks may counter each other, and the songs shown must always align with the picks. Example: Eminem and 50 Cent with about 30 percent new songs must lock to rap, not wander.

Server, `POST /api/quickplay` (extend, stay backward compatible: old request fields keep their meaning when the new fields are absent). New request fields: `taste` (bool, true selects the new behaviour), `artists` (picked artists, existing field), `reference_tracks` (list of library song ids, at most 30), `new_share` (integer 0 to 100, default 30), `new_artists` (bool, default true), `new_songs` (bool, default true). New response fields: `style` (list of {genre, share}), `counts` ({known, new}), and per song `new` (bool). Keep `results`, `total`.

Behaviour of the new pick (put it in a new module, for example `music_web/quick_play_taste.py`; `music_web/quick_play.py` and `music_web/__init__.py` must not grow beyond their size ceilings):
1. **Seeds**: the picked artists plus the artists of the reference tracks. With no picks at all, seeds are the listener's top artists from history (the same ranking `/api/quickplay/choices` uses), so Play works immediately.
2. **Style lock**: the genres of the seeds' songs (ignore "unsorted"), weighted by how many seed songs each genre has. Every song the queue adds, known or new, must have one of these genres. If every seed is unsorted there is no genre lock and only the artist rule applies. Seeds that disagree (for example a rap artist and a jazz artist) are not dropped and not mixed: each style gets slots in proportion to its number of seeds, at least 20 percent each, and filler for a style comes only from that style. The response reports the styles in `style` so the screen can say what the queue is locked to.
3. **Known songs** (the listener has played them before, per the listening history): about `100 - new_share` percent of the queue; at least 60 percent of these come from the seeds' own artists, the rest from the locked styles.
4. **New songs** (never played by this profile): about `new_share` percent. First the picked artists' unplayed songs, then, when `new_artists` is on, songs by other artists inside the locked styles; when `new_songs` is off there are no new songs and the share is 0 and the slider is disabled with a visible reason. With `new_artists` off, new songs come only from picked artists.
5. If a share cannot be met (not enough songs), fill from the other group and report the real split in `counts`. Never fill from outside the locked styles to hit a number.
6. Order with the existing `order()` spreading so one artist is not repeated back to back; keep the `seed` shuffle parameter deterministic.
7. The existing Deezer "songs not on the server yet" extras stay behind the More filters switch, keep their `new` flag true, and obey the style lock.
Tests (tests/test_quick_play_taste.py): Eminem plus 50 Cent seeds lock to the hip-hop genre set and every returned song is hip-hop; seeds from two styles split slots and never cross; known/new split matches `new_share` within one song when enough songs exist; `new_songs` off gives zero new; no seeds uses history; old request shape unchanged; invalid input rejected (types, ranges, list sizes); rate limit unchanged; the route inventory in docs/SECURITY_REVIEW.md still matches (no new route is needed).

## App

Rework `clients/FamilyHub.App/Components/QuickPlay.razor` and `clients/FamilyHub.App/wwwroot/quick-play.css` (split into components and partial CSS files; every file at most 500 lines, see tests/test_file_sizes.py). Requests are debounced (about 250 ms) and cancel superseded requests. The list updates in place: rows keyed by song id, rows that stay glide to their new position with a short CSS transition (reduced motion: no motion), no flash of an empty list while loading, focus and scroll positions are preserved, and a stale answer never replaces a newer one. Artist and song rows use native buttons with accessible names, `aria-pressed` for include and leave-out, visible focus, and keyboard operation (Tab, Shift+Tab, Enter, Space, arrow keys inside a row). The plus buttons stay inside the row's visible area at every scroll position. All text goes through the localiser with Hungarian translations in `Resources/Strings.hu.resx` (plain translations, no middle dots in interface text). Interface lessons in AGENTS.md apply (alignment of controls in a row, no horizontal page overflow, wide-window maximum widths, errors without raw HTTP codes, new-song star shows its meaning in an accessible name such as "New to you").

## Checks to run and report

- Server: `python scripts/run-server-tests.py` reports 0 new failures.
- App: Windows build `dotnet build clients/FamilyHub.App/FamilyHub.App.csproj -f net10.0-windows10.0.19041.0 -p:Platform=x64`, Android build `-f net10.0-android`, and `dotnet run --project clients/FamilyHub.Client.Core.Tests -v:q -nologo` (and Player, ServerWork).
- Browser (when the worker can run one): `tests/music_quick_play.cjs` updated for the new screen on the four default profiles, plus a check that the artist pick changes the song count and that no page-level horizontal scroll exists at 360, 1280 and 2000 px.
Report what you could not run.
