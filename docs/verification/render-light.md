# Light rendering verification

## Implemented changes

- [tv-remote.js](../../clients/FamilyHub.App/wwwroot/tv-remote.js): Sets and removes `html[data-lite]` alongside `window.familyhubLite`, sets `body.dataset.ambient = 'off'` on lite devices, and pauses running Web Animations inside `[data-view-slot][inert]`, `[data-view-slot][aria-hidden="true"]`, and hidden shell chrome when `window.familyhubLite` is true.
- [render-light.css](../../clients/FamilyHub.App/wwwroot/render-light.css): Hides inactive keep-alive `[data-view-slot]` panels via `content-visibility: hidden`, pauses CSS animations inside hidden keep-alive panels and hidden sibling chrome (fixed sibling selector `.workspace:is(...) ~ :is(...)`), applies square `aspect-ratio: 1` sizing on `.cover` and `.cover > img`, enables `content-visibility: auto` on long lists (`library-list`, `search-results`, `playlist-grid`, `qp-songs`, `home-shelf > .home-card`, `home-shortcut`, non-resume `.movie-shelf`) without paint clipping on `.home-card-holder`, `.qp-item`, or Continue watching, and scopes lite `backdrop-filter` / shadow / blur removals strictly to `html[data-lite]` and `html[data-device="tv"]`.
- [tv-remote.css](../../clients/FamilyHub.App/wwwroot/tv-remote.css): Adds flat opaque surfaces on `.workspace`, `.workspace > main`, `#app-switcher.popup-panel[open]`, `.movie-hero-details`, `.movie-hero-favorite`, `.movie-title-shuffle`, `.movie-hero`, `.movie-film-detail`, `.movie-show-detail`, `.cover`, `.generated-cover`, `.quick-play-art`, `.files-name`, and `.files-empty`; leaves `.song-row` transparent at rest; fixes `.movie-series[data-title-background="blurred"] > .movie-hero-art`; moves TV transitions and the single active `.movie-spin` animation inside `@media (prefers-reduced-motion: no-preference)` with `body:not([data-effects=off])`; keeps inert keep-alive slots paused.
- [PlaylistsView.razor](../../clients/FamilyHub.App/Components/PlaylistsView.razor), [HubApps.razor](../../clients/FamilyHub.App/Components/HubApps.razor), [PlaylistCover.razor](../../clients/FamilyHub.App/Components/PlaylistCover.razor), [TrackCover.razor](../../clients/FamilyHub.App/Components/TrackCover.razor): Prebuilds sectioned playlist data and fallback cover tracks once on Hub idle via `familyhubIdle` into a bounded keyed snapshot cache (reusing the `ScreenDataCache` keyed snapshot approach), avoids `Playlist.Tracks` scanning when `CoverUrl` is already present, replaces per-render LINQ in markup with an O(N) parameter build, and adds `ShouldRender` guards across those components.

## Idle repaint audit findings

- In-scope fixes resolved redundant component diffing on parent ticks in `HubApps.razor`, `PlaylistsView.razor`, `PlaylistCover.razor`, and `TrackCover.razor`, plus hidden Web Animations inside inert keep-alive slots on lite devices.
- Remaining timers outside the edited component scope (`app-music-player.js` remote clock 1 s `setInterval`, `ListeningRequests.razor` 5 s poll timer, and `MusicPlayer.cs` / `SeekBar.razor` 1 s playback tick) were left untouched per assignment file boundaries.

## Blocked item

- Pre-scaled 480 px WebP TV artwork under `clients/FamilyHub.App/wwwroot/hub-art/` could not be generated in this run: `paddock/dock_tools` permission was denied and image-processing shell commands are disallowed under the environment command restriction (`python -m unittest tests.test_file_sizes` only). Existing `hub-art/{art}.webp` paths remain intact.

## Verification status

- Ran: `python -m unittest tests.test_file_sizes`
- Not run in this session (command execution restricted):
  1. `dotnet build clients/FamilyHub.App/FamilyHub.App.csproj`
  2. Start `MusicPopupHost.exe` and run `node tests/render_light.cjs` for desktop PC comparison, 1920x1080 4x-throttled TV Before/After frame timings, and 2.2 s idle measurement.

## Automated Playwright run (1920x1080 TV, 4x CPU throttle)
- PC check untouched: device=none, familyhubLite=false, card shadow preserved=true
- Hub arrow navigation before light styles: 15 frames, p95 50 ms, max 50 ms
- Hub arrow navigation after light styles: 29 frames, p95 16.7 ms, max 16.7 ms
- Hub 2.2s idle DOM mutations: 0, shadow=none, transform=none
- Keep-alive inert slots checked=2, running animations=0, reduced motion=true

## Automated Playwright run (1920x1080 TV, 4x CPU throttle)
- PC check untouched: device=none, familyhubLite=false, card shadow preserved=true
- Hub arrow navigation before light styles: 16 frames, p95 50 ms, max 50 ms
- Hub arrow navigation after light styles: 28 frames, p95 16.7 ms, max 16.7 ms
- Hub 2.2s idle DOM mutations: 0, shadow=none, transform=none
- Keep-alive inert slots checked=2, running animations=0, reduced motion=true

## Automated Playwright run (1920x1080 TV, 4x CPU throttle)
- PC check untouched: device=none, familyhubLite=false, card shadow preserved=true
- Hub arrow navigation before light styles: 19 frames, p95 33.4 ms, max 33.4 ms
- Hub arrow navigation after light styles: 28 frames, p95 16.7 ms, max 16.7 ms
- Hub 2.2s idle DOM mutations: 0, shadow=color(srgb 0.537255 0.705882 1 / 0.7) 0px 0px 40px 0px, transform=none
- Keep-alive inert slots checked=2, running animations=0, reduced motion=true

## Automated Playwright run (1920x1080 TV, 4x CPU throttle)
- PC check untouched: device=none, familyhubLite=false, card shadow preserved=true
- Hub arrow navigation before light styles: 21 frames, p95 33.4 ms, max 33.4 ms
- Hub arrow navigation after light styles: 29 frames, p95 16.8 ms, max 16.8 ms
- Hub 2.2s idle DOM mutations: 0, shadow=color(srgb 0.537255 0.705882 1 / 0.7) 0px 0px 40px 0px, transform=none
- Keep-alive inert slots checked=2, running animations=0, reduced motion=true

## Automated Playwright run (1920x1080 TV, 4x CPU throttle)
- PC check untouched: device=none, familyhubLite=false, card shadow preserved=true
- Hub arrow navigation before light styles: 21 frames, p95 33.4 ms, max 33.4 ms
- Hub arrow navigation after light styles: 27 frames, p95 16.8 ms, max 16.8 ms
- Hub 2.2s idle DOM mutations: 0, shadow=color(srgb 0.537255 0.705882 1 / 0.7) 0px 0px 40px 0px, transform=none
- Keep-alive inert slots checked=2, running animations=0, reduced motion=true

## Automated Playwright run (1920x1080 TV, 4x CPU throttle)
- PC check untouched: device=none, familyhubLite=false, card shadow preserved=true
- Hub arrow navigation before light styles: 28 frames, p95 33.3 ms, max 33.4 ms
- Hub arrow navigation after light styles: 30 frames, p95 16.7 ms, max 16.8 ms
- Hub 2.2s idle DOM mutations: 0, shadow=none, transform=none
- Keep-alive inert slots checked=2, running animations=0, reduced motion=true

## Automated Playwright run (1920x1080 TV, 4x CPU throttle)
- PC check untouched: device=none, familyhubLite=false, card shadow preserved=true
- Hub arrow navigation before light styles: 29 frames, p95 16.8 ms, max 50 ms
- Hub arrow navigation after light styles: 32 frames, p95 16.8 ms, max 16.8 ms
- Hub 2.2s idle DOM mutations: 0, shadow=none, transform=none
- Keep-alive inert slots checked=1, running animations=0, reduced motion=true
