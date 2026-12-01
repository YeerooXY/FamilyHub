# Web client split plan

Source revision `6ffa34b14665c70306988c134d27efb47af62a26`. Follow section 6 of `docs/PLAN-2.2.0.md`: one extraction at a time, with the related tests before and after each move. Line estimates include room for imports and factory wiring. Measure every resulting source file and remove its grandfathered ceiling in `tests/test_file_sizes.py` when it reaches 500 lines or fewer.

For stylesheets, preserve the current entry URLs and use the ordered `@import` pattern in `movies.css`. The ranges below are inclusive and were checked at brace depth zero outside comments and strings. Keep whole media queries, supports blocks and keyframes in sequence. Before landing a split, compare the flattened rules with the original and check that all imports load through each entry URL. Preserve relative asset resolution and the order of the surrounding link elements.

## clients/FamilyHub.App/wwwroot/movies.js

- `movies.js` (~450 lines): Keep the public exports, `openMovies` composition, mount order and close lifecycle. Wire extracted factories through named dependencies as in `createCustomise`. Continue to import `el`, `button`, `select` and `icon` from `movie-dom.js` where needed.
- `movie-preferences.js` (~320 lines): Move module-level layout, quality, preference and screen helpers (27–67, 230–321), and the per-screen layout read, optimistic save and revision handling (469–553). Keep the player preference keys and saved payloads.
- `movie-library-preview.js` (~145 lines): Move preview catalogue generation and loading shapes (20–26, 68–111, 322–352), preserving the exports from the entry.
- `movie-library-client.js` (~170 lines): Move timeout and lookup helpers, bound requests, URL builders, bridge calls and lookup reports (14–19, 112–119, request and reporting setup at 383–455, non-connection bridge helpers through 592). Keep ticket, origin, timeout and abort handling.
- `movie-artwork.js` (~160 lines): Move `chainImages`, `backdropPalette`, `imageSource`, `cardArtwork`, `backdropSources`, `movieBackdrop` and the title-logo fallback.
- `movie-cards.js` (~345 lines): Move card facts and keys near 1800, `renderCast`, card download indicators (3409–3474), `newTitle` and `card`. Pass navigation, menu and download actions alongside the current item.
- `movie-shelf-lane.js` (~145 lines): Move `shelfLane` (3753–3875), preserving arrows, width measurements, current focus and paging signal.
- `movie-continue-menu.js` (~150 lines): Move `dismissContinue` and `continueMenu` (3545–3662) with the shared card and hero actions.
- `movie-series-downloads.js` (~170 lines): Move tracked-download initialization and helpers through `openDownloadedTitle` (3284–3408), including job/season matching, persistence and title handoff. Keep this store available to search and title pages.
- `movie-download-panel.js` (~260 lines): Move tray and queue DOM setup, panel visibility and positioning, dismissal and `renderDownloadQueue` (4582–4668 and 4781–4932). Keep unrelated catalogue and toolbar mounting in the entry.
- `movie-download-polling.js` (~200 lines): Move `watchHubDownloads` and activity helpers (175–229), `scheduleDownloads`, `refreshDownloadsAfterGrab`, `updateDownloads` and visibility observer. Inject the queue render and row refresh actions.
- `movie-audio-jobs.js` (~80 lines): Move `audioJobSlot`, `updateAudioJobSlot` and their pending-item bookkeeping around 4704–4769.
- `movie-home-hero.js` (~340 lines): Move banner setup, pager, rotation, trailer preview, artwork selection and `renderHero` (5014–5022, 5068–5255 and 5375–5490). Reuse `continueMenu` and `playAction` for the banner.
- `movie-trailers.js` (~85 lines): Move the trailer cache and lookup, `trailerFor` and `youtubeWatch` (1897–1963), shared by hero, title and search.
- `movie-home-library.js` (~450 lines): Move `resetHomeShelves`, `placeBrowseCards`, `shelf`, Home shelf construction, genre fetches, resume reload and Home refresh (3877–4111, 5032–5059, 5491–5576).
- `movie-home-layout.js` (~180 lines): Move background preference application, favourites actions, `renderHome`, resume-card rebuilding and Home layout application (5256–5374 and 5577–5627). Keep the existing `createCustomise` and pass its hooks through.
- `movie-external-results.js` (~340 lines): Move `externalResults` (4112–4413), including library matches, streaming/release results, partial sources and download actions. Reuse `buildReleaseSearch`.
- `movie-search.js` (~280 lines): Move form and result controls, progress and announcements, retry, season lookup, search requests, clear and keyboard handling (4415–4581 and search pieces of 4669–4702).
- `movie-series-page.js` (~455 lines): Move `openSeries` setup, film and series details, title/download handoff and related section through line 2553. Delegate season setup through a factory and retain the view snapshot consumed by routing.
- `movie-series-seasons.js` (~355 lines): Move the owned-series branch of `openSeries` (2554–2845) and shared episode fetch helpers (695–714). Own season selection, hydration, arrow navigation and scroll restoration.
- `movie-episode-rows.js` (~205 lines): Move `seasonRow` and `updateSeasonState` (3108–3283) with the existing episode and download-job shapes.
- `movie-title-facts.js` (~205 lines): Move `hasResumePosition`, `playAction`, title fact and ratings helpers, and `loadRelated` (2846–2965 and 3054–3107). Keep related shelf and player calls injectable.
- `movie-person-page.js` (~185 lines): Move `openPerson` and `lookupTitle` (1964–2129), including catalogue matching and page focus.
- `movie-navigation.js` (~280 lines): Move `publishNavigation`, `closeSeries`, spatial keyboard navigation, `stepBack` and browser history/route restoration (1831–1896 and 5631–5779, keeping overall close in the entry). Preserve film, series and person parent chains and visible opener lookup.
- `movie-playback-session.js` (~350 lines): Move connection handling, playback notices, fullscreen, teardown, bridge reporting and resume (554–570, 649–694, 715–867). Include `play`'s reporting listeners and usage sampling. Preserve report serialization and close-time sampling.
- `movie-playback-controller.js` (~320 lines): Keep the `play` entry (868–1799) as an orchestrator for generation guards, resume choice, session creation, retry, UI mount and next-episode, chapter and picture lookups. Keep `options` and the existing playback record.
- `movie-playback-source.js` (~235 lines): Move Jellyfin media/profile negotiation and stream selection (roughly 932–1095), retaining forced-transcode and stereo/surround fallbacks, bandwidth caps and resume checks.
- `movie-playback-tracks.js` (~400 lines): Move stream classification, track preferences, subtitle count/ranking and initial selection, and subtitle search, import and timing (primarily 128–164, 1116–1250 and 1340–1560). Keep request cancellation and version checks on track changes.
- `movie-web-player-engine.js` (~240 lines): Move video creation, native HLS detection, HLS script load (353–365), source attachment and media startup (910–931 and 1705–1780), engine diagnostics and disposal. Put the replaceable boundary here. The controller consumes `load(source, options)`, `play()`, `pause()`, `seek(seconds)`, track enumeration/selection, subtitle attachment/selection and playback events. Keep HTML media, hls.js and DOM media mechanics in the web adapter. Adapt the existing `buildPlayerUi` media hooks incrementally, with cycle-free access to the output surface, playback clock and cue events. Preserve the web implementation as the default.

Shared state: Give factories the existing `life`/request signals, API and bridge helpers, explicit current-state readers, targeted setters and current DOM nodes. Keep `seriesView` changes in routing (open person, open title, close), and `searchRequest`, `cancelSlowSearch`, `slowSearchNumber` and `updateReleaseProgress` in search (input, response and external results). Route `downloadItems`, `trackedDownloads` and `downloadRows` changes from polling, grabs, dismissals and title-page job updates through the owner of each queue record. Keep `pendingCards` and shelf refresh with Home. Close, connection changes, history and `play` currently share `current`, `resumeRequest`, `selection`, `playerLife` and the active player fields. Route those transitions through the playback owner. Keep `movieUi` updates serialized across server adoption and optimistic saves.
Tests: The movie suites live in `tests/movies_*.cjs`. Start with `node tests/movies_genre_shelves.cjs`, `node tests/movies_continue_series.cjs`, `node tests/movies_download_flow.cjs`, `node tests/movies_downloads.cjs`, `node tests/movies_home_layout.cjs`, `node tests/movies_customise.cjs`, `node tests/movies_search_bar.cjs`, `node tests/movies_web.cjs`, `node tests/movies_typing.cjs`, `node tests/movies_film_page.cjs`, `node tests/movies_series_page.cjs` and `node tests/movies_episodes.cjs`. For playback run `node tests/run-movie-suite.cjs` plus `node tests/movies_hls_path.cjs`, `node tests/movies_surround_audio.cjs` and `node tests/movies_subtitle_timing.cjs`. Direct fixtures link `/movies.css` and must continue to resolve it. Gaps include person-to-title history under overlap, simultaneous close/retry/track switch, real stream and device behavior, and parity with a future native engine.
Order: Take the low-coupling shelf and card drawing first (`shelfLane`, `card`, `continueMenu`, `renderCast`), then download queue, hero and search results. Move the remaining Home and shared helpers when their first consumer needs them. Split the title/season and person pages next, with navigation kept stable. Finish with `play`: isolate negotiation and tracks, then extract the engine and migrate consumers in the same step as the relevant contract tests.
Risk: Highest. Moving live reads to factory-time snapshots or changing listener installation order can break stale-request rejection, history, focus, progress reporting or queue updates. Preserve preview, loading, empty, retry and success behavior, URL sanitization, playback cancellation, focus return and reduced-motion behavior.

### openMovies closure inventory

Parsed with Acorn 8.17.0 bundled by the installed Node runtime. `openMovies` spans 366–5799 (5,434 inclusive lines). The inventory lists all 773 nested functions, including callbacks, methods and handlers. Locations are one-based line and column. Parent gives the immediately enclosing function's location, with `openMovies` implied by a dash. Counts cover each function's full source span. Reads, writes and mutations are direct references in each body or parameter list. Child callbacks get their own rows. The three rollups also count accesses from descendants to bindings outside the rolled-up function, including recursion. Module bindings and browser globals are excluded from closure counts. Imports and live host APIs still need to travel with their consumers.

`W` is binding assignment or update. `M` records member assignment and recognized mutating calls, with the receiver also counted as a read. Neither column follows aliases or counts side effects hidden inside called functions. This keeps assignment counts distinct from changes to shared objects or DOM nodes.

- `play` (932 lines, 64 closure names read or assigned, 13 assigned)
  - Reads `active, addAudio, app, appFullscreen, autoHintShown, cancelSlowSearch, cardArtwork, chooseResume, clearPlaybackNotice, closePlayback, closingPlayback, connectionRevision, current, currentConnection, enterPlayer, guideStarted, isFullscreen, isShortMovie, library, life, mediaBase, mediaUrl, movieUi, nativeFullscreen, note, noteLookupFailure, openSeries, openingMessage, play, player, playerEntryOpen, playerInfo, playerItem, playerLife, playerScroll, preferenceViewer, preview, publishNavigation, qualityFor, readResume, report, request, resumeRequest, savedPosition, scrollHost, searchLibrary, selection, send, seriesCardItem, seriesEpisodes, seriesView, session, setFullscreen, showPlaybackNotice, shuffleQueue, status, stepBack, stop, streamId, subtitleAttempts, toolbar, withinMovieLoad`
  - W `autoHintShown, current, guideStarted, playerEntryOpen, playerInfo, playerItem, playerLife, playerOpener, playerScroll, resumeRequest, shuffleQueue, streamId, video`
  - M `library, player, playerLife, resumeRequest, status, subtitleAttempts, toolbar`
- `openSeries` (716 lines, 69 closure names read or assigned, 2 assigned)
  - Reads `active, audioJobSlot, backdropSources, backgroundFor, boundedCall, browse, cancelSlowSearch, cardArtwork, catalogue, closeSeries, detailNumber, dismissContinue, downloadPercent, downloadRows, downloadedLibraryTitle, favoriteAction, hasResumePosition, homeStatus, isFavorite, largeBackdrop, library, loadDownloadMetadata, loadRatings, loadRelated, localEpisodes, markFavorite, movieBackdrop, movieUi, note, noteLookupFailure, placeBrowseCards, play, playAction, playPath, plural, preloadDetailImages, preview, progressOf, publishNavigation, query, queueEntry, quietMotion, relatedFailures, removeContinueLabel, removePath, renderCast, renderTitleFacts, results, resumeShelf, saveDownloads, scrollHost, searchLibrary, seasonDownload, seasonRow, seriesCatalogue, seriesView, session, setDownloadPanel, setTitleLogo, shelf, startSearch, status, titleKey, toolbar, trackedDownloads, trailerFor, updateSeasonState, withinMovieLoad, youtubeWatch`
  - W `detailNumber, seriesView`
  - M `browse, catalogue, homeStatus, query, results, scrollHost, status, toolbar`
- `externalResults` (302 lines, 39 closure names read or assigned, 3 assigned)
  - Reads `active, announceResults, app, backdropPalette, boundedCall, call, cancelSlowSearch, card, chainImages, current, downloadItems, life, openDownloadedTitle, plural, preferenceViewer, query, refreshDownloadsAfterGrab, releaseSeason, renderDownloadQueue, requestTitleAction, results, saveDownloads, searchAnnouncement, searchProgress, searchProgressText, seriesCatalogue, seriesView, session, shelfLane, slowSearchNumber, startSearch, startSearchProgress, stopSearchProgress, submit, titleHue, tmdbAttribution, trackedDownloads, youtubeWatch`
  - W `cancelSlowSearch, slowSearchNumber, updateReleaseProgress`
  - M `query, results, searchAnnouncement, searchProgress, searchProgressText, trackedDownloads`

<details>
<summary>All 773 functions and callbacks</summary>

| Location | Lines | Function | Parent | Reads | W | M |
| --- | ---: | --- | --- | --- | --- | --- |
| 368:62 | 3 | `map callback` | — | — | — | — |
| 371:47 | 1 | `filter callback` | — | — | — | — |
| 371:95 | 5 | `map callback` | — | — | — | — |
| 383:17 | 6 | `url` | — | `base` | — | — |
| 389:21 | 32 | `request` | — | `app, life, preview, previewItems, previewNextUp` | — | — |
| 394:45 | 1 | `find callback` | 389:21 | `params` | — | — |
| 396:70 | 1 | `flatMap callback` | 389:21 | — | — | — |
| 396:97 | 1 | `map callback` | 389:21 | — | — | — |
| 397:37 | 5 | `filter callback` | 389:21 | `group, params, path` | — | — |
| 402:61 | 1 | `sort callback` | 389:21 | — | — | — |
| 408:39 | 4 | `anonymous` | 389:21 | `abort, activeSignal` | `abort` | — |
| 409:21 | 1 | `abort` | 408:39 | `reject` | — | — |
| 421:22 | 11 | `mediaUrl` | — | `base, mediaBase, url` | — | — |
| 432:5 | 9 | `withinMovieLoad` | — | — | — | — |
| 434:24 | 1 | `cancel` | 432:5 | `bounded` | — | `bounded` |
| 441:27 | 2 | `searchLibrary` | — | `withinMovieLoad` | — | — |
| 442:25 | 1 | `withinMovieLoad callback` | 441:27 | `body, params, path, request` | — | — |
| 445:18 | 2 | `send` | — | `app` | — | — |
| 446:131 | 1 | `catch callback` | 445:18 | — | — | — |
| 447:18 | 6 | `note` | — | `active, lastNote, send` | — | `lastNote` |
| 453:31 | 4 | `noteLookupFailure` | — | `note` | — | — |
| 470:62 | 1 | `uiChanged` | — | — | — | — |
| 471:64 | 1 | `noticeChanged` | — | — | — | — |
| 473:26 | 4 | `applyThemeUi` | — | `host, movieUi` | — | `host` |
| 477:43 | 1 | `addEventListener "abort" callback` | — | — | — | — |
| 479:5 | 11 | `adoptUi` | — | `applyThemeUi, movieUi, preferenceViewer, uiChanged` | `movieUi` | — |
| 490:5 | 4 | `setUiNotice` | — | `customiseHooks` | `uiNotice` | — |
| 495:5 | 4 | `uiSaveFailed` | — | `note, setUiNotice` | — | — |
| 499:5 | 9 | `readServerUi` | — | `app, note, noteLookupFailure, preview` | — | — |
| 510:5 | 9 | `saveUi` | — | `applyThemeUi, movieUi, preferenceViewer, preview, queuedUiSaves, uiChanged, uiSaving` | `movieUi, queuedUiSaves, uiSaving` | — |
| 517:41 | 1 | `then callback` | 510:5 | `changes, sendUi` | — | — |
| 517:72 | 1 | `finally callback` | 510:5 | `queuedUiSaves` | `queuedUiSaves` | — |
| 519:5 | 34 | `sendUi` | — | `adoptUi, app, movieUi, note, preferenceViewer, queuedUiSaves, readServerUi, setUiNotice, uiSaveFailed` | `movieUi, uiConflict` | — |
| 521:23 | 1 | `retry` | 519:5 | `changes, saveUi` | — | — |
| 543:57 | 1 | `anonymous` | 519:5 | `changes, saveUi` | `uiConflict` | — |
| 544:52 | 1 | `anonymous` | 519:5 | `setUiNotice` | `uiConflict` | — |
| 555:5 | 7 | `currentConnection` | — | `app, connection` | — | — |
| 556:81 | 1 | `catch callback` | 555:5 | — | — | — |
| 562:24 | 1 | `qualityFor` | — | — | — | — |
| 563:5 | 6 | `connectionChanged` | — | `connectionRevision, current, resetHeroTrailer, scheduleHero` | `connectionRevision` | — |
| 571:18 | 4 | `call` | — | `app, preview` | — | — |
| 575:25 | 10 | `boundedCall` | — | `withinMovieLoad` | — | — |
| 575:70 | 10 | `withinMovieLoad callback` | 575:25 | `args, call, method` | — | — |
| 578:37 | 4 | `anonymous` | 575:70 | `bounded, cancel` | `cancel` | — |
| 579:22 | 1 | `cancel` | 578:37 | `bounded, reject` | — | — |
| 585:5 | 8 | `addAudio` | — | — | — | — |
| 586:72 | 1 | `onJob` | 585:5 | `scheduleDownloads` | — | — |
| 587:19 | 5 | `call` | 585:5 | `call, pendingAudioJobs` | — | `pendingAudioJobs` |
| 594:5 | 13 | `chainImages` | — | — | — | — |
| 596:25 | 8 | `advance` | 594:5 | `img, next, onExhausted` | — | `img` |
| 612:25 | 1 | `quietMotion` | — | — | — | — |
| 614:5 | 33 | `backdropPalette` | — | `backdropPalettes` | — | `backdropPalettes` |
| 616:79 | 29 | `anonymous` | 614:5 | `src` | — | — |
| 620:29 | 1 | `image.onerror` | 616:79 | `resolve` | — | — |
| 621:28 | 22 | `image.onload` | 616:79 | `image, resolve` | — | — |
| 638:40 | 3 | `map callback` | 621:28 | — | — | — |
| 649:5 | 8 | `clearPlaybackNotice` | — | `browse, noticeOpener, noticeTimer, playbackMessage, playbackNotice` | `noticeOpener` | `playbackMessage, playbackNotice` |
| 665:5 | 6 | `scheduleNoticeDismissal` | — | `noticeTimer` | `noticeTimer` | — |
| 667:34 | 3 | `setTimeout callback` | 665:5 | `clearPlaybackNotice, playbackNotice` | — | — |
| 672:43 | 1 | `addEventListener "abort" callback` | — | `noticeTimer` | — | — |
| 673:5 | 7 | `showPlaybackNotice` | — | `playbackMessage, playbackNotice, scheduleNoticeDismissal, status` | `noticeOpener` | `playbackMessage, playbackNotice, status` |
| 680:5 | 15 | `report` | — | `isShortMovie, pendingReportsByItem, reports` | `reports` | `pendingReportsByItem` |
| 686:38 | 1 | `then callback` | 680:5 | `action, data, playback, request` | — | — |
| 688:20 | 1 | `catch callback` | 680:5 | `active, note, playback, status` | — | `status` |
| 689:22 | 3 | `finally callback` | 680:5 | `data, pending, pendingReportsByItem` | — | `pendingReportsByItem` |
| 696:5 | 15 | `localEpisodes` | — | `request, session` | — | — |
| 706:45 | 1 | `filter callback` | 696:5 | — | — | — |
| 711:5 | 4 | `seriesEpisodes` | — | `life, withinMovieLoad` | — | — |
| 712:32 | 1 | `withinMovieLoad callback` | 711:5 | `item, localEpisodes` | — | — |
| 712:98 | 2 | `then callback` | 711:5 | — | — | — |
| 712:118 | 2 | `sort callback` | 712:98 | — | — | — |
| 719:27 | 1 | `appFullscreen` | — | `nativeFullscreen` | — | — |
| 720:26 | 2 | `isFullscreen` | — | `appFullscreen, nativeFullscreen, player, windowFullscreen` | — | — |
| 722:69 | 5 | `addEventListener "chrome-refresh" callback` | — | `player` | `windowFullscreen` | — |
| 727:5 | 12 | `setFullscreen` | — | `fullscreenRequest, isFullscreen, leavingPlayer` | `fullscreenRequest` | — |
| 731:30 | 6 | `anonymous` | 727:5 | `app, isFullscreen, nativeFullscreen, on, player` | `windowFullscreen` | — |
| 736:20 | 1 | `catch callback` | 727:5 | — | — | — |
| 736:41 | 1 | `finally callback` | 727:5 | — | `fullscreenRequest` | — |
| 739:5 | 9 | `enterPlayer` | — | `app, nativeFullscreen, player, setFullscreen` | `leavingPlayer` | `player` |
| 744:55 | 1 | `catch callback` | 739:5 | — | — | — |
| 746:75 | 1 | `catch callback` | 739:5 | — | — | — |
| 749:5 | 9 | `leavePlayer` | — | `app, fullscreenRequest, player, setFullscreen` | `leavingPlayer` | `player` |
| 756:76 | 1 | `catch callback` | 749:5 | — | — | — |
| 762:28 | 1 | `openingMessage` | — | — | — | — |
| 763:5 | 42 | `closePlayback` | — | `active, browse, closingPlayback, leavePlayer, library, openingMessage, player, playerEntryOpen, playerItem, playerOpener, playerScroll, publishNavigation, reports, resumeRequest, scrollHost, selection, seriesView, status, stop, toolbar` | `closingPlayback, playerEntryOpen, playerInfo, playerItem, playerOpener, playerScroll, selection, shuffleQueue, streamId` | `library, resumeRequest, scrollHost, status, toolbar` |
| 784:31 | 1 | `find callback` | 763:5 | `episodeId` | — | — |
| 797:31 | 3 | `then callback` | 763:5 | `active, closedSelection, reloadResume, selection` | — | — |
| 805:5 | 16 | `stop` | — | `current, player, playerLife, report, selection, send, video` | `current, playerLife, selection, video` | `player, playerLife, video` |
| 821:26 | 1 | `isShortMovie` | — | — | — | — |
| 822:27 | 1 | `savedPosition` | — | — | — | — |
| 823:5 | 8 | `readResume` | — | `pendingReportsByItem, withinMovieLoad` | — | — |
| 825:32 | 1 | `withinMovieLoad callback` | 823:5 | `item, request, session` | — | — |
| 826:19 | 1 | `then callback` | 823:5 | `item` | — | — |
| 826:49 | 4 | `catch callback` | 823:5 | `item, noteLookupFailure, signal` | — | — |
| 831:5 | 37 | `chooseResume` | — | — | — | — |
| 832:28 | 35 | `anonymous` | 831:5 | `cardArtwork, host, item, opener, player, plural, position, signal, total` | — | — |
| 834:48 | 1 | `button callback` | 832:28 | `dialog` | — | `dialog` |
| 835:53 | 1 | `button callback` | 832:28 | `dialog` | — | `dialog` |
| 836:46 | 1 | `button callback` | 832:28 | `dialog` | — | `dialog` |
| 857:46 | 1 | `addEventListener "close" callback` | 832:28 | `dialog, resolve` | — | — |
| 858:46 | 1 | `addEventListener "abort" callback` | 832:28 | `resolve` | — | — |
| 859:48 | 7 | `addEventListener "keydown" callback` | 832:28 | `close, restart, resume` | — | — |
| 868:5 | 932 | `play` | — | `active, appFullscreen, autoHintShown, cancelSlowSearch, chooseResume, closePlayback, closingPlayback, connectionRevision, current, currentConnection, enterPlayer, guideStarted, isFullscreen, isShortMovie, library, life, mediaUrl, movieUi, nativeFullscreen, note, openSeries, openingMessage, play, player, playerEntryOpen, playerInfo, playerItem, playerLife, playerScroll, preferenceViewer, preview, publishNavigation, qualityFor, readResume, resumeRequest, savedPosition, scrollHost, selection, seriesCardItem, seriesEpisodes, seriesView, setFullscreen, showPlaybackNotice, shuffleQueue, status, stepBack, streamId, toolbar, withinMovieLoad` | `autoHintShown, current, playerEntryOpen, playerLife, playerScroll, resumeRequest, video` | `library, player, playerLife, resumeRequest, status, toolbar` |
| 881:9 | 27 | `openPlayer` | 868:5 | `clearPlaybackNotice, current, item, opener, opening, options, player, playerEntryOpen, playerItem, playerLife, publishNavigation, selection, status, stop, streamId` | `guideStarted, opened, playerEntryOpen, playerInfo, playerItem, playerLife, playerOpener, rev, shuffleQueue, streamId` | `player, status` |
| 890:83 | 1 | `from callback` | 881:9 | — | — | — |
| 919:29 | 6 | `diagnostics` | 868:5 | `audioIndex, forceTranscode, hlsError, httpStatus, media, selectedAudio` | — | — |
| 925:31 | 4 | `captureStatus` | 868:5 | — | `httpStatus` | — |
| 948:90 | 1 | `map callback` | 868:5 | — | — | — |
| 949:31 | 1 | `condition` | 868:5 | — | — | — |
| 962:34 | 11 | `playbackInfo` | 868:5 | `burnedSubtitle, forceTranscode, item, limit, outputChannels, profile, request, session, toneMap` | — | — |
| 974:33 | 1 | `withinMovieLoad callback` | 868:5 | `audioIndex, forceTranscode, playbackInfo, sourceId` | — | — |
| 983:58 | 1 | `find callback` | 868:5 | — | — | — |
| 988:48 | 1 | `withinMovieLoad callback` | 868:5 | `audioIndex, forceTranscode, playbackInfo, source` | — | — |
| 1009:62 | 1 | `filter callback` | 868:5 | — | — | — |
| 1010:48 | 1 | `filter callback` | 868:5 | — | — | — |
| 1017:41 | 1 | `find callback` | 868:5 | — | — | — |
| 1018:38 | 2 | `find callback` | 868:5 | `knownOriginalLanguage, originalName` | — | — |
| 1020:38 | 1 | `find callback` | 868:5 | — | — | — |
| 1025:45 | 1 | `find callback` | 868:5 | `source` | — | — |
| 1026:28 | 1 | `find callback` | 868:5 | — | — | — |
| 1031:44 | 1 | `find callback` | 868:5 | `chosenAudio` | — | — |
| 1033:25 | 3 | `filter callback` | 868:5 | `chosenAudio, chosenTrack` | — | — |
| 1036:23 | 1 | `sort callback` | 868:5 | — | — | — |
| 1044:32 | 1 | `some callback` | 868:5 | `requestedAudio` | — | — |
| 1046:46 | 1 | `find callback` | 868:5 | `defaultAudio, requestedAudio` | — | — |
| 1050:56 | 1 | `withinMovieLoad callback` | 868:5 | `customAudio, playbackInfo, source` | — | — |
| 1050:131 | 1 | `catch callback` | 868:5 | — | — | — |
| 1063:101 | 1 | `filter callback` | 868:5 | — | — | — |
| 1064:58 | 1 | `every callback` | 868:5 | — | — | — |
| 1098:28 | 6 | `updateUsage` | 868:5 | `receivedBytes, ui` | `receivedBytes` | — |
| 1104:28 | 9 | `sampleUsage` | 868:5 | `request, usageId, usagePending` | `usagePending` | — |
| 1106:31 | 4 | `then callback` | 1104:28 | `playback` | — | — |
| 1110:32 | 1 | `catch callback` | 1104:28 | `method, noteLookupFailure` | — | — |
| 1111:34 | 1 | `finally callback` | 1104:28 | — | `usagePending` | — |
| 1116:33 | 2 | `subtitleUrl` | 868:5 | `item, mediaUrl, source, usageId` | — | — |
| 1119:13 | 15 | `readLineCount` | 868:5 | `life, subtitleCounts, withinMovieLoad` | — | `subtitleCounts` |
| 1122:87 | 10 | `withinMovieLoad callback` | 1119:13 | `subtitleUrl, track` | — | — |
| 1126:65 | 5 | `reduce callback` | 1122:87 | — | — | — |
| 1128:56 | 1 | `findIndex callback` | 1126:65 | — | — | — |
| 1129:92 | 1 | `filter callback` | 1126:65 | — | — | — |
| 1131:45 | 1 | `catch callback` | 1119:13 | `key, subtitleCounts` | — | `subtitleCounts` |
| 1138:51 | 1 | `find callback` | 868:5 | `selectedAudio` | — | — |
| 1143:58 | 1 | `some callback` | 868:5 | `wantedSubtitle` | — | — |
| 1147:77 | 1 | `filter callback` | 868:5 | `original` | — | — |
| 1162:34 | 9 | `audioPick.onchange` | 868:5 | `audio, audioPick, burnedSubtitle, forceTranscode, item, media, metadataLoaded, opener, options, play, playback, resume, source` | — | — |
| 1164:98 | 1 | `find callback` | 1162:34 | `index` | — | — |
| 1180:13 | 7 | `addSubtitleTrack` | 868:5 | `media, subtitleUrl, textTracks` | — | `media, textTracks` |
| 1187:13 | 7 | `removeSubtitleTrack` | 868:5 | `media, textTracks` | — | `textTracks` |
| 1191:59 | 1 | `find callback` | 1187:13 | `track` | — | — |
| 1194:13 | 9 | `populateSubtitles` | 868:5 | `addSubtitleTrack, subtitlePick, subtitles, textTracks` | — | `subtitlePick` |
| 1208:37 | 13 | `playback.setSubtitles` | 868:5 | `audioIndex, audioLanguage, burnedSubtitle, initialSubtitle, notice, playback, preferredAudio, selectedAudio, subtitlePick, textTracks` | — | `notice, playback, subtitlePick` |
| 1221:13 | 11 | `chooseSubtitle` | 868:5 | `burnedSubtitle, item, media, metadataLoaded, opener, options, play, playback, resume, selectedAudio, source, subtitles` | — | — |
| 1222:45 | 1 | `find callback` | 1221:13 | `index` | — | — |
| 1233:13 | 6 | `rememberSubtitleChoice` | 868:5 | `preferenceViewer, prefs, subtitles` | — | `prefs` |
| 1234:83 | 1 | `find callback` | 1233:13 | `index` | — | — |
| 1239:37 | 5 | `subtitlePick.onchange` | 868:5 | `chooseSubtitle, rememberSubtitleChoice, subtitlePick` | — | — |
| 1246:38 | 6 | `media.onloadedmetadata` | 868:5 | `current, media, metadataLoaded, playback, resume` | `metadataLoaded` | `media` |
| 1253:30 | 5 | `progress` | 868:5 | `current, media, playback, report` | `last` | — |
| 1258:31 | 16 | `media.onplaying` | 868:5 | `app, current, guideLookup, item, media, playback, report, send, status` | `last` | `playback, status` |
| 1265:65 | 1 | `catch callback` | 1258:31 | — | — | — |
| 1266:60 | 5 | `then callback` | 1258:31 | `current, guideRating, guideStarted, media, playback, ui` | `guideStarted` | — |
| 1274:34 | 3 | `media.ontimeupdate` | 868:5 | `last, media, progress` | — | — |
| 1279:29 | 5 | `media.onended` | 868:5 | `current, media, playback, report` | — | `playback` |
| 1285:28 | 26 | `failed` | 868:5 | `burnedSubtitle, current, diagnostics, direct, forceTranscode, hlsError, item, media, metadataLoaded, nativePlaylist, nativeRetried, note, opener, play, playback, recovering, resume, selectedAudio, source, startNative, ui` | `nativeRetried, recovering` | — |
| 1309:41 | 1 | `showFailure callback` | 1285:28 | `item, opener, play, retry` | — | — |
| 1311:29 | 1 | `media.onerror` | 868:5 | `failed` | — | — |
| 1316:25 | 13 | `anonymous` | 868:5 | — | — | — |
| 1319:38 | 4 | `onSuccess` | 1316:25 | `captureStatus, onSuccess` | — | — |
| 1323:36 | 4 | `onError` | 1316:25 | `captureStatus, onError` | — | — |
| 1331:51 | 8 | `on callback` | 868:5 | `Hls, failed` | `hlsError, httpStatus` | — |
| 1346:42 | 1 | `some callback` | 868:5 | `selectedAudio` | — | — |
| 1348:61 | 1 | `report` | 868:5 | `ui` | — | — |
| 1349:38 | 1 | `useAudioElement` | 868:5 | `ui` | — | — |
| 1356:33 | 1 | `timingTrack` | 868:5 | `subtitles` | — | — |
| 1356:56 | 1 | `find callback` | 1356:33 | `code` | — | — |
| 1357:13 | 6 | `watchTiming` | 868:5 | `timingJobs` | — | `timingJobs` |
| 1363:31 | 1 | `forEach callback` | 868:5 | `watchTiming` | — | — |
| 1364:33 | 1 | `syncFailure` | 868:5 | — | — | — |
| 1365:13 | 5 | `scheduleTimingPoll` | 868:5 | `playerSignal, pollTiming, timingJobs, timingPanelOpen, timingRequest, timingTimer` | `timingTimer` | — |
| 1370:13 | 40 | `pollTiming` | 868:5 | `addSubtitleTrack, app, playback, playerSignal, removeSubtitleTrack, scheduleTimingPoll, searchingSubtitles, subtitleItem, syncFailure, timingErrors, timingJobs, timingRequest, timingTrack, ui` | `timingErrors, timingRequest, timingTimer` | `timingJobs` |
| 1372:57 | 1 | `filter callback` | 1370:13 | — | — | — |
| 1372:97 | 1 | `map callback` | 1370:13 | — | — | — |
| 1411:23 | 6 | `timing` | 868:5 | `timingJobs, timingTrack` | — | — |
| 1417:22 | 9 | `panel` | 868:5 | `scheduleTimingPoll, timingTimer` | `timingErrors, timingPanelOpen, timingRequest, timingTimer` | — |
| 1426:26 | 15 | `run` | 868:5 | `app, playerSignal, scheduleTimingPoll, searchingSubtitles, subtitleItem, syncFailure, timingJobs, ui` | — | `timingJobs` |
| 1442:52 | 1 | `addEventListener "abort" callback` | 868:5 | `subtitleSync` | — | — |
| 1444:24 | 3 | `message` | 868:5 | — | — | — |
| 1447:27 | 13 | `find` | 868:5 | `playerSignal, remote, searchLibrary` | — | — |
| 1455:42 | 1 | `filter callback` | 1447:27 | — | — | — |
| 1460:26 | 70 | `add` | 868:5 | `app, chooseSubtitle, item, playback, playerSignal, populateSubtitles, readLineCount, remote, removeSubtitleTrack, scheduleTimingPoll, searchLibrary, source, subtitleItem, subtitles, ui` | `initialSubtitle` | `subtitles` |
| 1461:40 | 5 | `readTracks` | 1460:26 | `playerSignal, searchLibrary, session, subtitlePath` | — | — |
| 1463:58 | 1 | `find callback` | 1461:40 | `source` | — | — |
| 1464:65 | 1 | `filter callback` | 1461:40 | — | — | — |
| 1486:56 | 1 | `anonymous` | 1460:26 | — | — | — |
| 1495:59 | 1 | `filter callback` | 1460:26 | `code` | — | — |
| 1496:55 | 2 | `filter callback` | 1460:26 | `existing` | — | — |
| 1496:79 | 2 | `some callback` | 1496:55 | `track` | — | — |
| 1502:54 | 1 | `find callback` | 1460:26 | `subtitlePick` | — | — |
| 1504:45 | 1 | `some callback` | 1460:26 | `stream` | — | — |
| 1508:40 | 1 | `forEach callback` | 1460:26 | `code, saved, watchTiming` | — | — |
| 1516:70 | 2 | `find callback` | 1460:26 | `prior` | — | — |
| 1532:34 | 24 | `subtitleSearch.run` | 868:5 | `playerSignal, searchingSubtitles, subtitleSearch, subtitles, ui` | `searchingSubtitles` | `subtitleSearch` |
| 1543:43 | 2 | `sort callback` | 1532:34 | — | — | — |
| 1556:13 | 13 | `autoSubtitles` | 868:5 | `item, options, preferenceViewer, source, subtitleAttempts, subtitleLanguage, subtitleSearch, subtitles, wantsSubtitles` | — | `subtitleAttempts` |
| 1570:39 | 17 | `playback.refreshQuality` | 868:5 | `audioIndex, burnedSubtitle, current, currentConnection, forceTranscode, item, media, metadataLoaded, opener, options, play, playback, quality, qualityChange, qualityFor, resume, source, ui, usagePending` | `playbackConnection, qualityChange` | — |
| 1587:65 | 1 | `map callback` | 868:5 | — | — | — |
| 1591:61 | 1 | `some callback` | 868:5 | — | — | — |
| 1593:29 | 1 | `map callback` | 868:5 | — | — | — |
| 1605:32 | 1 | `chapterFailed` | 868:5 | `method, note` | — | — |
| 1606:32 | 1 | `previewFailed` | 868:5 | `method, note` | — | — |
| 1607:36 | 1 | `segmentSeekFailed` | 868:5 | `method, note` | — | — |
| 1609:31 | 15 | `playbackInfo` | 868:5 | `channels, encodedVideo, fallbackHeight, inputCodec, inputRange, media, method, outputCodec, playbackConnection, reason, receivedBytes, selectedAudioTrack` | — | — |
| 1625:28 | 1 | `findAudio` | 868:5 | `addAudio, item, player, playerSignal` | — | — |
| 1643:34 | 2 | `metadata` | 868:5 | `playerSignal, withinMovieLoad` | — | — |
| 1643:72 | 1 | `withinMovieLoad callback` | 1643:34 | `item, kind, request` | — | — |
| 1644:28 | 1 | `catch callback` | 1643:34 | `method, noteLookupFailure, playerSignal, reportKind` | — | — |
| 1645:77 | 3 | `then callback` | 868:5 | `playerSignal, ui` | — | — |
| 1650:36 | 24 | `readImages` | 868:5 | `chapterMediaId, item, playerSignal, prefs, searchLibrary, session, source, ui` | — | — |
| 1655:52 | 1 | `find callback` | 1650:36 | `item` | — | — |
| 1656:53 | 1 | `find callback` | 1650:36 | `chapterMediaId` | — | — |
| 1658:30 | 4 | `map callback` | 1650:36 | `chapterMediaId, mediaUrl` | — | — |
| 1662:33 | 1 | `filter callback` | 1650:36 | — | — | — |
| 1662:101 | 1 | `sort callback` | 1650:36 | — | — | — |
| 1664:114 | 3 | `find callback` | 1650:36 | — | — | — |
| 1665:132 | 1 | `every callback` | 1664:114 | — | — | — |
| 1670:30 | 2 | `url` | 1650:36 | `chapterMediaId, images, item, mediaUrl` | — | — |
| 1674:41 | 1 | `catch callback` | 868:5 | `method, noteLookupFailure, playerSignal` | — | — |
| 1678:84 | 10 | `then callback` | 868:5 | `cardArtwork, current, item, playback, shuffled, ui` | — | — |
| 1681:37 | 1 | `filter callback` | 1678:84 | `item` | — | — |
| 1682:47 | 1 | `sort callback` | 1678:84 | — | — | — |
| 1683:53 | 1 | `setEpisodes callback` | 1678:84 | `opener, play` | — | — |
| 1684:50 | 1 | `findIndex callback` | 1678:84 | `item` | — | — |
| 1686:39 | 1 | `setNext callback` | 1678:84 | `opener, play, shuffled` | — | — |
| 1687:26 | 3 | `catch callback` | 868:5 | `method, noteLookupFailure, playerSignal` | — | — |
| 1691:74 | 1 | `addEventListener "ended" callback` | 868:5 | `closePlayback` | — | — |
| 1705:32 | 9 | `startMedia` | 868:5 | `current, media, nativeRetried, paused, playback, recovering` | — | `media` |
| 1708:36 | 5 | `catch callback` | 1705:32 | `current, failed, media, nativeRetried, playback, recovering, retried, ui` | — | — |
| 1714:13 | 52 | `startNative` | 868:5 | `failed, media, nativeRetried, playerSignal, startMedia, stream, ui, withinMovieLoad` | `metadataLoaded, recovering` | `media` |
| 1716:35 | 2 | `isCurrent` | 1714:13 | `active, current, nativeRetried, playback, playerSignal, requestSignal, rev, selection` | — | — |
| 1725:53 | 33 | `withinMovieLoad callback` | 1714:13 | `isCurrent, mediaBase, stream` | — | — |
| 1726:34 | 7 | `read` | 1725:53 | `bounded` | — | — |
| 1746:80 | 9 | `anonymous` | 1725:53 | `bounded` | — | — |
| 1747:43 | 5 | `retry` | 1746:80 | `bounded, resolve, retry, timer` | — | — |
| 1800:5 | 7 | `progressOf` | — | `isShortMovie` | — | — |
| 1808:5 | 5 | `titleHue` | — | — | — | — |
| 1813:20 | 1 | `plural` | — | — | — | — |
| 1815:18 | 5 | `chip` | — | — | — | — |
| 1820:22 | 1 | `titleKey` | — | — | — | — |
| 1821:22 | 1 | `playedAt` | — | — | — | — |
| 1822:5 | 7 | `seriesCardItem` | — | — | — | — |
| 1831:5 | 7 | `publishNavigation` | — | `app, playerEntryOpen, playerItem, preview, seriesView` | — | — |
| 1836:102 | 1 | `catch callback` | 1831:5 | — | — | — |
| 1838:5 | 58 | `closeSeries` | — | `browse, browseShelves, clearPlaybackNotice, downloadToggle, downloadTray, publishNavigation, relatedFailures, resetHomeShelves, results, scrollHost, seriesCardItem, seriesView, status, submit, toolbar` | `seriesView` | `browse, results, scrollHost, status, toolbar` |
| 1850:87 | 2 | `find callback` | 1838:5 | `opener` | — | — |
| 1863:43 | 1 | `forEach callback` | 1838:5 | — | — | — |
| 1874:29 | 1 | `filter callback` | 1838:5 | `opener` | — | — |
| 1878:43 | 1 | `flatMap callback` | 1838:5 | — | — | — |
| 1879:31 | 1 | `find callback` | 1838:5 | `job, sameDownloadedTitle` | — | — |
| 1880:42 | 1 | `find callback` | 1838:5 | `kind` | — | — |
| 1881:86 | 2 | `find callback` | 1838:5 | `replacement` | — | — |
| 1897:5 | 5 | `rememberTrailer` | — | `trailers` | — | `trailers` |
| 1902:5 | 9 | `localTrailerFor` | — | `rememberTrailer, searchLibrary, trailers` | — | — |
| 1908:33 | 1 | `find callback` | 1902:5 | — | — | — |
| 1911:5 | 35 | `trailerFor` | — | `boundedCall, localTrailerFor, noteLookupFailure, preview, rememberTrailer, searchLibrary, session, trailers` | — | — |
| 1946:5 | 18 | `youtubeWatch` | — | — | — | — |
| 1956:24 | 6 | `link.onclick` | 1946:5 | `app, link, watchUrl` | — | `link` |
| 1960:24 | 1 | `catch callback` | 1956:24 | `watchUrl` | — | — |
| 1964:5 | 161 | `openPerson` | — | `browse, cardArtwork, catalogue, detailNumber, publishNavigation, results, scrollHost, seriesView, setDownloadPanel, toolbar` | `detailNumber, seriesView` | `browse, catalogue, results, scrollHost, toolbar` |
| 1968:33 | 1 | `button "" callback` | 1964:5 | `closeSeries` | — | — |
| 1970:57 | 1 | `button callback` | 1964:5 | `load` | — | — |
| 1972:57 | 7 | `button callback` | 1964:5 | `bio, biography, excerpt, expand` | — | `bio, expand` |
| 1996:45 | 3 | `addEventListener "keydown" callback` | 1964:5 | `closeSeries` | — | — |
| 2009:9 | 83 | `load` | 1964:5 | `bio, biography, busy, chainImages, excerpt, expand, facts, heading, message, owned, person, portrait, renderMore, retry, shelfLane, shelves, signal, withinMovieLoad` | `biography, busy, excerpt` | `bio, expand, facts, heading, message, retry, shelves` |
| 2014:35 | 36 | `withinMovieLoad callback` | 2009:9 | `owned, person` | — | — |
| 2015:40 | 14 | `libraryCredits` | 2014:35 | `actor, bounded, request, session` | — | — |
| 2024:57 | 1 | `filter callback` | 2015:40 | — | — | — |
| 2029:34 | 12 | `metadata` | 2014:35 | `actor, bounded, boundedCall, request, session` | — | — |
| 2042:58 | 1 | `then callback` | 2014:35 | — | `owned` | — |
| 2042:91 | 3 | `catch callback` | 2014:35 | `noteLookupFailure, signal` | — | — |
| 2045:53 | 1 | `then callback` | 2014:35 | — | `person` | — |
| 2045:91 | 3 | `catch callback` | 2014:35 | `noteLookupFailure, signal` | — | — |
| 2080:38 | 1 | `map callback` | 2009:9 | `card` | — | — |
| 2092:9 | 31 | `renderMore` | 1964:5 | `cardArtwork, lookupTitle, owned, person, requestTitleAction, session, shelves` | — | `shelves` |
| 2094:51 | 1 | `filter callback` | 2092:9 | — | — | — |
| 2095:53 | 1 | `filter callback` | 2092:9 | — | — | — |
| 2096:22 | 1 | `map callback` | 2092:9 | — | — | — |
| 2097:47 | 2 | `filter callback` | 2092:9 | `localIds, localNames` | — | — |
| 2108:41 | 1 | `button "" callback` | 2092:9 | `open, openSeries, target` | — | — |
| 2126:5 | 4 | `lookupTitle` | — | — | — | — |
| 2130:5 | 716 | `openSeries` | — | `audioJobSlot, browse, cancelSlowSearch, cardArtwork, catalogue, detailNumber, downloadRows, favoriteAction, largeBackdrop, loadDownloadMetadata, movieUi, playAction, playPath, preview, relatedFailures, removeContinueLabel, removePath, scrollHost, searchLibrary, seriesView, session, shelf, trackedDownloads` | `detailNumber` | `catalogue` |
| 2135:33 | 1 | `button "" callback` | 2130:5 | `closeSeries` | — | — |
| 2170:35 | 7 | `updateEpisodeScroll` | 2130:5 | `episodesColumn, heading` | — | `episodesColumn, heading` |
| 2178:46 | 9 | `addEventListener "keydown" callback` | 2130:5 | `list` | — | — |
| 2191:40 | 1 | `observeEpisodeScroll` | 2130:5 | `resize` | — | `resize` |
| 2192:50 | 1 | `addEventListener "abort" callback` | 2130:5 | `resize` | — | — |
| 2214:37 | 6 | `button "" callback` | 2130:5 | `description, read` | — | `description, read` |
| 2229:33 | 9 | `updateDescription` | 2130:5 | `description, heading, overview, read, section` | — | `description, heading, read` |
| 2241:50 | 1 | `addEventListener "abort" callback` | 2130:5 | `resize` | — | — |
| 2244:45 | 3 | `addEventListener "keydown" callback` | 2130:5 | `closeSeries` | — | — |
| 2248:45 | 1 | `find callback` | 2130:5 | `item` | — | — |
| 2254:22 | 36 | `show` | 2130:5 | `browse, fromHistory, fromResults, handoff, heading, isCollection, keepFocus, parent, publishNavigation, quietMotion, results, scrollHost, section, setDownloadPanel, staged, status, toolbar, updateDescription, updateEpisodeScroll, view` | `seriesView` | `browse, handoff, parent, results, scrollHost, section, status, toolbar` |
| 2277:31 | 7 | `clean` | 2254:22 | `animation, results, seriesView` | — | `results` |
| 2304:35 | 10 | `button "" callback` | 2130:5 | `continuing, detailStatus, dismissContinue, remove` | — | `remove` |
| 2307:68 | 6 | `dismissContinue callback` | 2304:35 | `playButton, remove, view` | `removed, selectedMovie` | `playButton` |
| 2319:44 | 4 | `button callback` | 2130:5 | `item, query, startSearch` | — | `query` |
| 2328:29 | 10 | `view.syncContinue` | 2130:5 | `continuing, demo, heading, job, lookup, playButton, remove, removed, resumeShelf, selectedMovie, signal` | `continuing, removed` | `remove` |
| 2330:49 | 1 | `find callback` | 2328:29 | `item, titleKey` | — | — |
| 2347:27 | 27 | `updateJob` | 2130:5 | `downloadPercent, downloadedLibraryTitle, homeStatus, isSeries, item, job, lastAnnounced, localTitle, lookingUp, playButton, queueEntry, section, seriesView, signal, trackStatus, view` | `lastAnnounced, lookingUp` | `homeStatus, trackStatus` |
| 2359:68 | 6 | `then callback` | 2347:27 | `playButton, signal, trackStatus, tracks` | `localTitle` | `trackStatus` |
| 2364:32 | 1 | `finally callback` | 2347:27 | — | `lookingUp` | — |
| 2374:31 | 1 | `view.updateDownload` | 2130:5 | `updateJob` | — | — |
| 2375:56 | 1 | `view.shouldPollLibrary` | 2130:5 | `downloadPercent, job, localTitle, queueEntry` | — | — |
| 2379:32 | 9 | `updateBackdrop` | 2130:5 | `backdrop, backdropKey, backdropSources, item, movieBackdrop, movieUi, section` | `backdrop, backdropKey` | `backdrop` |
| 2390:42 | 1 | `addEventListener "abort" callback` | 2130:5 | `stopCastLayout` | — | — |
| 2393:31 | 9 | `placeSections` | 2130:5 | `cast, episodesColumn, isSeries, list, movieUi` | — | `cast` |
| 2403:9 | 13 | `updateDetails` | 2130:5 | `backgroundFor, cast, facts, heading, isSeries, item, job, movieUi, overview, renderCast, renderTitleFacts, section, setTitleLogo, stopCastLayout, updateBackdrop, updateDescription` | `stopCastLayout` | `overview, section` |
| 2419:88 | 11 | `then callback` | 2130:5 | `cardArtwork, intro, item, job, placeBrowseCards, prepareSignal, saveDownloads, trackedDownloads, updateDetails` | — | `intro, job` |
| 2433:37 | 1 | `catch callback` | 2130:5 | — | — | — |
| 2433:54 | 10 | `then callback` | 2130:5 | `cardArtwork, favorite, intro, isFavorite, isSeries, item, markFavorite, signal, updateDetails, view` | — | `intro` |
| 2434:76 | 1 | `find callback` | 2433:54 | `item` | — | — |
| 2443:56 | 1 | `catch callback` | 2130:5 | — | — | — |
| 2443:71 | 1 | `then callback` | 2130:5 | `item, loadRatings, signal` | — | — |
| 2444:19 | 1 | `then callback` | 2130:5 | `signal, updateDetails` | — | — |
| 2444:86 | 1 | `catch callback` | 2130:5 | — | — | — |
| 2447:61 | 1 | `button callback` | 2130:5 | `loadTrailer` | — | — |
| 2450:13 | 28 | `loadTrailer` | 2130:5 | `busy, detailStatus, heading, item, noteLookupFailure, playPath, retry, signal, trailerFor, youtubeWatch` | `busy` | `detailStatus, retry` |
| 2457:73 | 1 | `button callback` | 2450:13 | `found, play, trailer` | — | — |
| 2478:49 | 1 | `catch callback` | 2130:5 | — | — | — |
| 2480:23 | 21 | `reveal` | 2130:5 | `active, controller, handoff, homeStatus, item, parent, section, seriesView, show, staged, view` | — | `controller, homeStatus, section` |
| 2482:60 | 1 | `then callback` | 2480:23 | `preloadDetailImages, prepareSignal, section` | — | — |
| 2482:117 | 1 | `catch callback` | 2480:23 | — | — | — |
| 2507:39 | 4 | `button "" callback` | 2130:5 | `action, retry` | — | `action` |
| 2524:45 | 5 | `addEventListener "blur" callback` | 2130:5 | `action, loaded, related` | — | `action, related` |
| 2529:27 | 19 | `retry` | 2130:5 | `action, item, loadRelated, loaded, related, relatedFailure, relatedTitle, section, signal, status, updateEpisodeScroll` | `loaded` | `action, related, status` |
| 2549:30 | 1 | `then callback` | 2130:5 | `prepareSignal, retry` | — | — |
| 2551:52 | 1 | `reveal callback` | 2130:5 | `heading, job, playButton` | — | — |
| 2565:36 | 10 | `map callback` | 2130:5 | — | — | — |
| 2566:38 | 4 | `button "" callback` | 2565:36 | `arrow, direction, lane, quietMotion` | — | `lane` |
| 2579:55 | 4 | `button callback` | 2130:5 | `episodes, play, shuffle` | — | — |
| 2586:29 | 1 | `seasonFocus` | 2130:5 | `heading, pills, selectedSeason` | — | — |
| 2587:9 | 14 | `updateSeasonArrows` | 2130:5 | `arrows, lane, pills, seasonFocus, seasonOutline, seasons, selectedSeason` | — | `arrows, seasonOutline, seasons` |
| 2605:46 | 1 | `addEventListener "abort" callback` | 2130:5 | `resize` | — | — |
| 2607:9 | 5 | `selectSeason` | 2130:5 | `pills, updateSeasonArrows` | `selectedSeason` | — |
| 2614:20 | 1 | `retry` | 2130:5 | `load` | — | — |
| 2618:20 | 1 | `retry` | 2130:5 | `load` | — | — |
| 2622:20 | 1 | `retry` | 2130:5 | `choose, selectedSeason` | — | — |
| 2632:23 | 5 | `local` | 2130:5 | `downloadedLibraryTitle, item, job, localEpisodes, localTitle` | `localTitle` | — |
| 2637:22 | 4 | `tmdb` | 2130:5 | `details, item, seriesCatalogue` | — | — |
| 2641:9 | 5 | `loadSeason` | 2130:5 | `available, boundedCall, pictures, tmdbId` | — | `pictures` |
| 2643:99 | 1 | `catch callback` | 2641:9 | — | — | — |
| 2646:37 | 9 | `view.restoreEpisodeScroll` | 2130:5 | `episodesColumn, list, scrollHost` | — | `episodesColumn, list, scrollHost` |
| 2655:9 | 30 | `renderSeason` | 2130:5 | `available, continuing, episodeOutage, episodes, episodesColumn, item, job, library, libraryOutage, list, metadata, metadataOutage, pictures, pills, playButton, scrollHost, seasonFocus, seasonRow, section, selectedMovie, signal, tmdbId, updateEpisodeScroll, view` | `selectedMovie` | `episodeOutage, libraryOutage, list, metadataOutage` |
| 2661:40 | 1 | `find callback` | 2655:9 | `hasResumePosition` | — | — |
| 2662:28 | 1 | `find callback` | 2655:9 | — | — | — |
| 2680:89 | 2 | `find callback` | 2655:9 | `key` | — | — |
| 2685:9 | 34 | `choose` | 2130:5 | `episodeStatus, list, pictures, pills, plural, renderSeason, revision, seasonFocus, selectSeason, signal, summarize, tmdbId, withinMovieLoad` | `revision` | `episodeStatus, list` |
| 2697:42 | 5 | `setTimeout callback` | 2685:9 | `change, list, previous, revision, signal` | — | `list` |
| 2703:43 | 1 | `withinMovieLoad callback` | 2685:9 | `loadSeason, number` | — | — |
| 2719:9 | 3 | `summarize` | 2130:5 | `available, episodes, metadata, summary` | — | `summary` |
| 2722:9 | 93 | `load` | 2130:5 | `busy, list, seasonLoading, seasons, signal, summary, withinMovieLoad` | `busy` | `list, seasonLoading, summary` |
| 2736:39 | 72 | `withinMovieLoad callback` | 2722:9 | `available, downloadPercent, episodes, heading, job, lane, list, loadSeason, local, metadata, note, pills, preferredSeason, queueEntry, quiet, renderSeason, revision, seasonFocus, seasonOutline, seasons, selectSeason, selectedSeason, shuffle, summarize, tmdb, updateSeasonArrows, view` | `episodes, metadata, tmdbId` | `available, heading, lane, pills, seasons, shuffle` |
| 2738:109 | 1 | `catch callback` | 2736:39 | — | — | — |
| 2739:63 | 1 | `catch callback` | 2736:39 | — | — | — |
| 2767:63 | 1 | `find callback` | 2736:39 | `progressOf` | — | — |
| 2768:57 | 1 | `filter callback` | 2736:39 | — | — | — |
| 2768:101 | 1 | `map callback` | 2736:39 | — | — | — |
| 2769:64 | 1 | `sort callback` | 2736:39 | — | — | — |
| 2776:71 | 1 | `some callback` | 2736:39 | `focusedPill, pills` | — | — |
| 2785:104 | 8 | `button callback` | 2736:39 | `choose, n, pills, publishNavigation, selectedSeason, view` | — | `view` |
| 2815:32 | 1 | `view.refreshProgress` | 2130:5 | `load` | — | — |
| 2816:43 | 6 | `view.shouldPollLibrary` | 2130:5 | `available, downloadPercent, job, queueEntry` | — | — |
| 2819:60 | 1 | `some callback` | 2816:43 | `job` | — | — |
| 2822:31 | 10 | `view.updateDownload` | 2130:5 | `downloadPercent, item, job, list, pills, seasonDownload, updateJob, updateSeasonState` | — | — |
| 2834:101 | 1 | `button callback` | 2130:5 | `choose, preferredSeason` | — | — |
| 2846:5 | 4 | `hasResumePosition` | — | `isShortMovie, progressOf` | — | — |
| 2850:5 | 57 | `playAction` | — | — | — | — |
| 2852:35 | 4 | `button "" callback` | 2850:5 | `action, direct, item, play, start` | — | — |
| 2861:27 | 25 | `action.setMovie` | 2850:5 | `action, hasResumePosition, hero, item, start, titlePage, where, words` | `direct, item, start` | `action, where, words` |
| 2888:30 | 17 | `action.setDownload` | 2850:5 | `action, downloadPath, item, playPath, where, words` | — | `action, where, words` |
| 2908:23 | 1 | `streamsOf` | — | — | — | — |
| 2909:21 | 1 | `videoOf` | — | `streamsOf` | — | — |
| 2909:50 | 1 | `find callback` | 2909:21 | — | — | — |
| 2910:5 | 12 | `libraryQuality` | — | `chip, videoOf` | — | — |
| 2922:5 | 8 | `titleFacts` | — | `libraryQuality, streamsOf` | — | — |
| 2930:5 | 15 | `renderTitleFacts` | — | `chip, ratingIcons, titleFacts` | — | — |
| 2952:5 | 14 | `loadRatings` | — | `boundedCall, note, preferenceViewer, preview` | — | — |
| 2958:122 | 1 | `catch callback` | 2952:5 | — | — | — |
| 2966:5 | 16 | `setTitleLogo` | — | `chainImages, imageSource` | — | — |
| 2978:23 | 1 | `logo.onload` | 2966:5 | `logo, text` | — | `logo, text` |
| 2982:5 | 72 | `renderCast` | — | `chainImages, imageSource, preview, titleHue` | — | — |
| 2984:51 | 1 | `filter callback` | 2982:5 | — | — | — |
| 2998:61 | 1 | `button "" callback` | 2982:5 | `action, openPerson, person` | — | — |
| 3004:77 | 1 | `map callback` | 2982:5 | — | — | — |
| 3023:58 | 1 | `find callback` | 2982:5 | `focusedActor` | — | — |
| 3030:21 | 15 | `fit` | 2982:5 | `cast, names, target` | — | — |
| 3043:26 | 1 | `forEach callback` | 3030:21 | `shown` | — | — |
| 3049:16 | 4 | `anonymous` | 2982:5 | `fit, resize` | — | — |
| 3054:5 | 54 | `loadRelated` | — | `boundedCall, browseShelves, card, chainImages, lookupTitle, shelfLane, trackedDownloads, withinMovieLoad` | — | — |
| 3068:23 | 7 | `index` | 3054:5 | `item, matchedTitle, owned` | — | `matchedTitle, owned` |
| 3076:60 | 1 | `some callback` | 3054:5 | `owned` | — | — |
| 3077:35 | 12 | `withinMovieLoad callback` | 3054:5 | `index, item, matches, request, session` | — | — |
| 3087:34 | 1 | `some callback` | 3077:35 | `owned` | — | — |
| 3097:83 | 1 | `card callback` | 3054:5 | `openSeries, pick, target` | — | — |
| 3108:5 | 145 | `seasonRow` | — | `audioJobSlot, chainImages, isShortMovie, libraryQuality, movieUi, preferenceViewer, progressOf, session, updateSeasonState, url` | — | — |
| 3117:62 | 5 | `button callback` | 3108:5 | `item, number, query, startSearch` | — | `query` |
| 3123:65 | 1 | `map callback` | 3108:5 | — | — | — |
| 3124:35 | 6 | `map callback` | 3108:5 | `catalogue` | — | `catalogue` |
| 3133:32 | 1 | `some callback` | 3108:5 | `index` | — | — |
| 3135:19 | 1 | `sort callback` | 3108:5 | — | — | — |
| 3138:27 | 10 | `addRating` | 3108:5 | `loadRatings, ratingEntries, signal` | — | `ratingEntries` |
| 3141:52 | 6 | `then callback` | 3138:27 | `episode, showScore, signal, target` | — | — |
| 3148:106 | 6 | `anonymous` | 3108:5 | `addRating, ratingEntries, ratingObserver` | — | — |
| 3155:31 | 5 | `row.stopRatings` | 3108:5 | `ratingEntries, ratingObserver, row, signal` | — | `ratingEntries` |
| 3164:49 | 1 | `button "" callback` | 3108:5 | `action, episode, play` | — | — |
| 3179:62 | 1 | `find callback` | 3108:5 | — | — | — |
| 3197:35 | 4 | `showScore` | 3108:5 | `ratingChip` | — | `ratingChip` |
| 3208:41 | 1 | `queueMicrotask callback` | 3108:5 | `action, addRating` | — | — |
| 3230:99 | 4 | `map callback` | 3108:5 | `detailNumber` | `detailNumber` | — |
| 3254:5 | 30 | `updateSeasonState` | — | `downloadPercent, downloadRemaining, jobIncludesSeason, queueEntry, seasonDownload` | — | — |
| 3293:5 | 3 | `saveDownloads` | — | `downloadsKey, trackedDownloads` | — | — |
| 3296:29 | 2 | `downloadPercent` | — | — | — | — |
| 3298:5 | 6 | `downloadRemaining` | — | — | — | — |
| 3304:27 | 1 | `releaseSeason` | — | — | — | — |
| 3305:5 | 5 | `seriesCatalogue` | — | `boundedCall` | — | — |
| 3310:5 | 3 | `jobIncludesSeason` | — | — | — | — |
| 3313:5 | 7 | `sameDownloadedTitle` | — | — | — | — |
| 3320:5 | 4 | `queueEntry` | — | `downloadItems` | — | — |
| 3321:35 | 2 | `find callback` | 3320:5 | `job` | — | — |
| 3324:5 | 16 | `seasonDownload` | — | `downloadItems, downloadPercent, jobIncludesSeason, queueEntry` | — | — |
| 3329:35 | 10 | `find callback` | 3324:5 | `key, number, releaseSeason` | — | — |
| 3340:5 | 9 | `downloadedLibraryTitle` | — | `searchLibrary, session` | — | — |
| 3343:132 | 1 | `catch callback` | 3340:5 | — | — | — |
| 3344:76 | 2 | `filter callback` | 3340:5 | `item` | — | — |
| 3346:26 | 1 | `find callback` | 3340:5 | `id` | — | — |
| 3347:23 | 1 | `find callback` | 3340:5 | `id, item` | — | — |
| 3349:5 | 22 | `loadDownloadMetadata` | — | `boundedCall` | — | — |
| 3353:100 | 1 | `catch callback` | 3349:5 | — | — | — |
| 3354:79 | 3 | `find callback` | 3349:5 | `item, kind` | — | — |
| 3360:86 | 1 | `catch callback` | 3349:5 | — | — | — |
| 3366:93 | 3 | `map callback` | 3349:5 | — | — | — |
| 3371:5 | 14 | `preloadDetailImages` | — | — | — | — |
| 3373:73 | 11 | `map callback` | 3371:5 | — | — | — |
| 3375:79 | 1 | `catch callback` | 3373:73 | — | — | — |
| 3376:32 | 7 | `anonymous` | 3373:73 | `img, signal` | — | — |
| 3377:46 | 1 | `addEventListener "load" callback` | 3376:32 | `img, resolve` | — | — |
| 3377:90 | 1 | `catch callback` | 3377:46 | — | — | — |
| 3378:31 | 1 | `check` | 3376:32 | `img, resolve` | — | — |
| 3379:47 | 1 | `addEventListener "error" callback` | 3376:32 | `check` | — | — |
| 3385:5 | 23 | `openDownloadedTitle` | — | `browse, openSeries` | — | — |
| 3385:75 | 1 | `anonymous` | 3385:5 | — | — | — |
| 3388:22 | 1 | `stop` | 3385:5 | `preparation` | — | `preparation` |
| 3392:24 | 1 | `cancelled` | 3385:5 | `browse, fromResults, opener, sourceSignal` | — | — |
| 3396:40 | 4 | `anonymous` | 3385:5 | `preparation` | `timer` | — |
| 3397:32 | 1 | `setTimeout callback` | 3396:40 | `handoff, resolve` | — | `handoff` |
| 3409:5 | 14 | `downloadRing` | — | `downloadPath` | — | — |
| 3423:5 | 32 | `updateCardDownload` | — | `downloadItems, downloadPercent, queueEntry` | — | — |
| 3426:57 | 16 | `filter callback` | 3423:5 | `card, key, releaseSeason, releaseTail` | — | — |
| 3456:5 | 18 | `attachCardDownload` | — | `cardDownloadNumber, downloadRing, session, updateCardDownload` | `cardDownloadNumber` | — |
| 3475:5 | 4 | `imageSource` | — | `preview, previewArt, url` | — | — |
| 3479:5 | 30 | `cardArtwork` | — | `chainImages, titleHue` | — | — |
| 3498:71 | 1 | `filter callback` | 3479:5 | — | — | — |
| 3498:103 | 2 | `map callback` | 3479:5 | `imageSource` | — | — |
| 3509:5 | 6 | `backdropSources` | — | — | — | — |
| 3513:67 | 1 | `filter callback` | 3509:5 | — | — | — |
| 3515:5 | 23 | `movieBackdrop` | — | `backdropSources, chainImages, preferenceViewer` | — | — |
| 3524:13 | 1 | `replace callback` | 3515:5 | `width` | — | — |
| 3525:92 | 1 | `filter callback` | 3515:5 | — | — | — |
| 3526:18 | 1 | `map callback` | 3515:5 | `imageSource, width` | — | — |
| 3527:24 | 4 | `settle` | 3515:5 | `art, onSettled` | — | `art` |
| 3538:22 | 4 | `newTitle` | — | — | — | — |
| 3545:5 | 43 | `dismissContinue` | — | `active, homeStatus, quietMotion, removingContinue, renderHome, request, resumeShelf, titleKey` | — | `homeStatus, removingContinue, resumeShelf` |
| 3561:46 | 1 | `filter callback` | 3545:5 | `key, titleKey` | — | — |
| 3564:73 | 1 | `filter callback` | 3545:5 | — | — | — |
| 3577:47 | 1 | `catch callback` | 3545:5 | — | — | — |
| 3588:46 | 1 | `addEventListener "pointerdown" callback` | — | `closeContinueMenu` | — | — |
| 3589:39 | 1 | `addEventListener "resize" callback` | — | `closeContinueMenu` | — | — |
| 3592:5 | 70 | `continueMenu` | — | `detailsPath, removeContinueLabel, removePath` | — | — |
| 3598:33 | 19 | `button "" callback` | 3592:5 | `beforeOpen, close, closeContinueMenu, menu, more, remove` | `closeContinueMenu` | `menu, more, remove` |
| 3621:9 | 13 | `close` | 3592:5 | `menu, more` | `closeContinueMenu` | `menu, more` |
| 3626:52 | 4 | `requestAnimationFrame callback` | 3621:9 | `more` | — | `more` |
| 3634:52 | 4 | `button callback` | 3592:5 | `close, continueError, dismissContinue, item, more` | — | — |
| 3638:45 | 4 | `button callback` | 3592:5 | `close, openInfo` | — | — |
| 3649:42 | 8 | `addEventListener "keydown" callback` | 3592:5 | `close, info, remove` | — | — |
| 3657:43 | 3 | `addEventListener "focusout" callback` | 3592:5 | `close, menu` | — | — |
| 3663:5 | 90 | `card` | — | `attachCardDownload, cardArtwork, continueMenu, heartPath, movieUi, newTitle, preview, progressOf, searchPath, seriesCardItem, titleKey` | — | — |
| 3674:30 | 12 | `button "" callback` | 3663:5 | `b, continuing, findRelease, item, life, movieUi, openDownloadedTitle, openSeries, pendingDownload, play, preview, title` | — | `b` |
| 3680:28 | 1 | `catch callback` | 3674:30 | `homeStatus` | — | `homeStatus` |
| 3681:30 | 1 | `finally callback` | 3674:30 | `b` | — | `b` |
| 3745:55 | 1 | `continueMenu callback` | 3663:5 | `item, more, openSeries, title` | — | — |
| 3746:13 | 1 | `continueMenu callback` | 3663:5 | `tile` | — | — |
| 3753:5 | 123 | `shelfLane` | — | — | — | — |
| 3760:24 | 1 | `cancel` | 3753:5 | `animation` | `animation, destination` | — |
| 3761:27 | 1 | `maxScroll` | 3753:5 | `viewport` | — | — |
| 3762:22 | 2 | `step` | 3753:5 | `rows` | — | — |
| 3764:9 | 29 | `slide` | 3753:5 | `cancel, destination, maxScroll, quietMotion, viewport` | `animation, destination` | `viewport` |
| 3768:28 | 10 | `finish` | 3764:9 | `cancel, from, immediate, markVisible, related, rows, shelfStatus, viewport` | — | `shelfStatus` |
| 3772:39 | 1 | `index` | 3768:28 | `rows` | — | — |
| 3784:26 | 7 | `tick` | 3764:9 | `destination, finish, from, quietMotion, related, started, tick, viewport` | `animation` | `viewport` |
| 3793:36 | 10 | `map callback` | 3753:5 | `title` | — | — |
| 3794:38 | 4 | `button "" callback` | 3793:36 | `arrow, destination, direction, pageSize, slide, step, viewport` | — | — |
| 3804:9 | 17 | `markVisible` | 3753:5 | `arrows, maxScroll, related, rows, viewport` | — | `arrows` |
| 3821:9 | 14 | `update` | 3753:5 | `arrows, catalogue, lane, markVisible, pageSize, query, rows, viewport` | `pageSize` | `catalogue, lane, rows` |
| 3835:9 | 9 | `reveal` | 3753:5 | `cancel, destination, pageSize, related, rows, slide, step, viewport` | — | — |
| 3844:27 | 1 | `lane.revealCard` | 3753:5 | `reveal` | — | — |
| 3846:52 | 3 | `addEventListener "mousedown" callback` | 3753:5 | — | — | — |
| 3849:48 | 8 | `addEventListener "click" callback` | 3753:5 | `destination, pageSize, slide, step, viewport` | — | — |
| 3858:71 | 1 | `anonymous` | 3753:5 | `cancel, update` | — | — |
| 3861:42 | 1 | `addEventListener "abort" callback` | 3753:5 | `cancel, resize` | — | — |
| 3865:42 | 4 | `addEventListener "focusin" callback` | 3753:5 | `related, reveal, rows` | — | — |
| 3869:42 | 5 | `addEventListener "keydown" callback` | 3753:5 | `arrows` | — | — |
| 3874:38 | 1 | `reset` | 3753:5 | `markVisible, slide` | — | — |
| 3877:5 | 3 | `resetHomeShelves` | — | `browseShelves` | — | — |
| 3881:5 | 82 | `placeBrowseCards` | — | `browseShelves, card, chainImages, collectionsShelf, downloadItems, downloadRows, favoriteShelf, genreShelves, pendingCards, recentShelf, submit, trackedDownloads, updateCardDownload` | `pendingCards` | — |
| 3883:45 | 1 | `flatMap callback` | 3881:5 | `seriesCardItem` | — | — |
| 3887:55 | 1 | `map callback` | 3881:5 | — | — | — |
| 3889:48 | 1 | `find callback` | 3881:5 | `entry` | — | — |
| 3896:80 | 1 | `some callback` | 3881:5 | `job` | — | — |
| 3899:21 | 1 | `sort callback` | 3881:5 | — | — | — |
| 3901:28 | 1 | `some callback` | 3881:5 | `job, sameDownloadedTitle` | — | — |
| 3902:48 | 1 | `some callback` | 3881:5 | `job, sameDownloadedTitle` | — | — |
| 3903:59 | 1 | `find callback` | 3881:5 | `job, sameDownloadedTitle` | — | — |
| 3919:62 | 1 | `filter callback` | 3881:5 | `reserved` | — | — |
| 3924:66 | 1 | `flatMap callback` | 3881:5 | — | — | — |
| 3955:57 | 1 | `find callback` | 3881:5 | `pendingTitle, sameDownloadedTitle` | — | — |
| 3963:5 | 149 | `shelf` | — | `browse, browseShelves, life, shelfLane` | — | `browseShelves` |
| 3969:45 | 1 | `button callback` | 3963:5 | `load, offset` | — | — |
| 3977:20 | 1 | `retry` | 3963:5 | `load, offset` | — | — |
| 3977:53 | 1 | `focus` | 3963:5 | `heading, section, submit` | — | — |
| 3979:92 | 1 | `updateArrows` | 3963:5 | — | — | — |
| 3991:9 | 116 | `load` | 3963:5 | `active, announceResults, busy, card, cards, extra, format, grid, heading, isShortMovie, lanes, more, offset, outage, preview, renderHome, request, resume, searchLane, searchLibrary, searchRow, section, session, shelfLane, signal, state, stopSearchProgress, submit, term, title, titleKey, type` | `busy, offset, searchCount, searchLane, searchRow` | `cards, lanes, more, outage, searchRow, section, state, submit` |
| 4006:123 | 1 | `catch callback` | 3991:9 | — | — | — |
| 4008:125 | 1 | `catch callback` | 3991:9 | — | — | — |
| 4014:93 | 1 | `filter callback` | 3991:9 | — | — | — |
| 4015:69 | 2 | `filter callback` | 3991:9 | `extra, type` | — | — |
| 4018:42 | 1 | `filter callback` | 3991:9 | `isShortMovie` | — | — |
| 4019:32 | 1 | `sort callback` | 3991:9 | `playedAt` | — | — |
| 4021:42 | 6 | `filter callback` | 3991:9 | `seen, titleKey` | — | `seen` |
| 4034:66 | 8 | `map callback` | 3991:9 | `bounded, playedAt, preview, request, session` | — | — |
| 4039:54 | 1 | `catch callback` | 4034:66 | — | — | — |
| 4043:43 | 1 | `map callback` | 3991:9 | `playedAt` | — | — |
| 4044:31 | 1 | `sort callback` | 3991:9 | — | — | — |
| 4044:81 | 1 | `map callback` | 3991:9 | — | — | — |
| 4112:5 | 302 | `externalResults` | — | `backdropPalette, chainImages, life, preferenceViewer, results, session, startSearchProgress, submit, titleHue, youtubeWatch` | `updateReleaseProgress` | `results` |
| 4126:9 | 8 | `stopMoreSearch` | 4112:5 | `cancelSlowSearch, moreSearch, searchProgress, stopMoreSearch, stopSearchProgress` | `cancelSlowSearch, moreSearch` | `moreSearch, searchProgress` |
| 4136:9 | 8 | `showDetails` | 4112:5 | `alternate, plural, runtime` | — | `alternate, runtime` |
| 4150:23 | 1 | `alive` | 4112:5 | `active, panel, signal` | — | — |
| 4151:9 | 38 | `showMatchingTitles` | 4112:5 | `alive, card, chainImages, findRelease, otherSources, panel, results, shelfLane, signal, tmdbAttribution` | `externalCount, matchingShelf` | `otherSources, results` |
| 4154:41 | 4 | `filter callback` | 4151:9 | `libraryNames` | — | — |
| 4154:124 | 4 | `some callback` | 4154:41 | `item` | — | — |
| 4171:147 | 6 | `card callback` | 4151:9 | `item, query, startSearch, term` | — | `query` |
| 4183:30 | 1 | `some callback` | 4151:9 | — | — | — |
| 4189:28 | 6 | `getMatches` | 4112:5 | `call, term` | — | — |
| 4189:66 | 6 | `then callback` | 4189:28 | `alive, release` | — | — |
| 4194:18 | 1 | `catch callback` | 4189:28 | — | — | — |
| 4196:31 | 5 | `then callback` | 4112:5 | `hasReleases, releaseLookup, showMatchingTitles` | — | — |
| 4201:44 | 39 | `buildReleaseSearch callback` | 4112:5 | `alive, boundedCall, call, session, signal, stopMoreSearch, term, videoOutage, youtubeFailed` | `hasReleases, youtubeFailed` | `videoOutage` |
| 4204:89 | 1 | `catch callback` | 4201:44 | — | — | — |
| 4205:82 | 1 | `catch callback` | 4201:44 | — | — | — |
| 4206:47 | 1 | `catch callback` | 4201:44 | — | — | — |
| 4212:72 | 2 | `filter callback` | 4201:44 | — | — | — |
| 4214:39 | 1 | `filter callback` | 4201:44 | — | — | — |
| 4214:105 | 1 | `map callback` | 4201:44 | — | — | — |
| 4215:104 | 1 | `catch callback` | 4201:44 | — | — | — |
| 4225:37 | 1 | `map callback` | 4201:44 | — | — | — |
| 4226:31 | 5 | `map callback` | 4201:44 | `metadata` | — | — |
| 4232:39 | 1 | `some callback` | 4201:44 | — | — | — |
| 4239:48 | 30 | `anonymous` | 4112:5 | `active, call, openDownloadedTitle, refreshDownloadsAfterGrab, releaseSeason, renderDownloadQueue, saveDownloads, signal, trackedDownloads` | — | `trackedDownloads` |
| 4266:113 | 1 | `catch callback` | 4239:48 | — | — | — |
| 4271:25 | 5 | `sourceIcon` | 4112:5 | `sourceIcons` | — | `sourceIcons` |
| 4273:44 | 1 | `then callback` | 4271:25 | `app, indexer` | — | — |
| 4273:107 | 1 | `catch callback` | 4271:25 | — | — | — |
| 4276:28 | 30 | `onSlowSources` | 4112:5 | `alive, call, current, emptyAfterSearch, message, moreSearch, plural, release, searchProgress, searchProgressText, seriesView, slowSearchNumber, stopMoreSearch, term` | `cancelSlowSearch, emptyAfterSearch, hasReleases, moreSearch, slowSearchNumber` | `message, release, searchProgress, searchProgressText` |
| 4282:31 | 1 | `abort` | 4276:28 | `call, searchId` | — | — |
| 4282:92 | 1 | `catch callback` | 4282:31 | — | — | — |
| 4306:25 | 1 | `matchTitle` | 4112:5 | `boundedCall, signal` | — | — |
| 4307:28 | 5 | `seriesSeasons` | 4112:5 | `seriesCatalogue, signal` | — | — |
| 4309:74 | 1 | `map callback` | 4307:28 | — | — | — |
| 4310:29 | 1 | `filter callback` | 4307:28 | — | — | — |
| 4313:26 | 4 | `preferences` | 4112:5 | `preferenceViewer` | — | — |
| 4317:19 | 2 | `save` | 4112:5 | `preferenceViewer` | — | — |
| 4320:31 | 5 | `downloadProgress` | 4112:5 | `downloadItems` | — | — |
| 4322:43 | 2 | `find callback` | 4320:31 | `key` | — | — |
| 4325:24 | 20 | `onResults` | 4112:5 | `hasReleases, matchingShelf, otherSources, panel, release, results, searchAnnouncement, showDetails, videoOutage, youtubeFailed` | — | `matchingShelf, otherSources, panel, searchAnnouncement, videoOutage` |
| 4355:41 | 1 | `focus` | 4112:5 | `release, submit` | — | — |
| 4359:42 | 1 | `focus` | 4112:5 | `downloads, submit` | — | — |
| 4363:9 | 11 | `requestRow` | 4112:5 | `alive, requestTitleAction` | — | — |
| 4374:9 | 23 | `findDownloads` | 4112:5 | `alive, call, downloadOutage, downloads, showDetails, term` | `requestCount` | `downloadOutage, downloads` |
| 4390:42 | 1 | `map callback` | 4374:9 | `reply, requestRow` | — | — |
| 4403:48 | 10 | `then callback` | 4112:5 | `alive, announceResults, externalCount, findRelease, message, moreSearch, release, requestCount, stopSearchProgress, videoOutage` | `emptyAfterSearch` | `message` |
| 4406:29 | 1 | `some callback` | 4403:48 | — | — | — |
| 4430:30 | 1 | `button "" callback` | — | `clearSearch` | — | — |
| 4449:5 | 29 | `requestTitleAction` | — | `requestStates` | — | — |
| 4449:69 | 1 | `anonymous` | 4449:5 | `active` | — | — |
| 4456:38 | 18 | `button callback` | 4449:5 | `action, alive, call, item, message, requestStates, row, season` | — | `action, message` |
| 4478:5 | 5 | `startSearchProgress` | — | `searchProgress, searchProgressText` | — | `searchProgress, searchProgressText` |
| 4483:5 | 5 | `stopSearchProgress` | — | `searchProgress, searchProgressText` | — | `searchProgress, searchProgressText` |
| 4488:5 | 7 | `announceResults` | — | `plural, results, searchAnnouncement, searchCount` | — | `searchAnnouncement` |
| 4495:5 | 11 | `replaceSearchResults` | — | `results, searchAnnouncement, searchRequest, searchTimer, stopSearchProgress, submit` | `searchCount, submittedTerm, updateReleaseProgress` | `results, searchAnnouncement, searchRequest, submit` |
| 4506:5 | 11 | `resetSearch` | — | `browse, clear, closeSeries, homeScrollTop, query, replaceSearchResults, resetHomeShelves, scrollHost, seriesView` | `homeScrollTop` | `browse, clear, scrollHost` |
| 4517:5 | 6 | `showSearch` | — | `browse, clear, header, homeScrollTop, scrollHost` | `homeScrollTop` | `browse, clear, scrollHost` |
| 4523:5 | 9 | `findSeason` | — | `searchLibrary, session, withinMovieLoad` | — | — |
| 4526:44 | 1 | `filter callback` | 4523:5 | `title` | — | — |
| 4527:45 | 1 | `withinMovieLoad callback` | 4523:5 | `matches` | — | — |
| 4527:92 | 1 | `map callback` | 4527:45 | `bounded, localEpisodes, season` | — | — |
| 4528:37 | 2 | `flatMap callback` | 4523:5 | — | — | — |
| 4528:66 | 1 | `filter callback` | 4528:37 | `season` | — | — |
| 4529:18 | 1 | `map callback` | 4528:37 | `index, matches` | — | — |
| 4532:5 | 34 | `startSearch` | — | `closeSeries, externalResults, preview, query, replaceSearchResults, resetSearch, results, searchRequest, seriesView, shelf, showSearch, startSearchProgress, submit, submittedTerm` | `searchRequest, submittedTerm` | `submit` |
| 4553:25 | 7 | `noMatch` | 4532:5 | `externalResults, preview, searchedOtherSources, signal, term` | `searchedOtherSources` | — |
| 4562:41 | 1 | `anonymous` | 4532:5 | — | — | — |
| 4562:83 | 1 | `some callback` | 4562:41 | `term` | — | — |
| 4563:28 | 1 | `anonymous` | 4532:5 | `findSeason, season, signal` | — | — |
| 4566:21 | 5 | `form.onsubmit` | — | `query, results, startSearch` | — | — |
| 4571:21 | 7 | `query.oninput` | — | `query, replaceSearchResults, resetSearch, showSearch` | `searchTimer` | — |
| 4576:34 | 1 | `setTimeout callback` | 4571:21 | `startSearch` | — | — |
| 4594:39 | 1 | `button "" callback` | — | `downloadsPanel, setDownloadPanel` | — | — |
| 4595:47 | 1 | `button callback` | — | `setDownloadPanel` | — | — |
| 4603:5 | 12 | `setDownloadPanel` | — | `closeDownloads, downloadPanelRequest, downloadToggle, downloadsPanel, positionDownloadTray` | `downloadPanelRequest` | `closeDownloads, downloadPanelRequest, downloadToggle, downloadsPanel` |
| 4615:5 | 20 | `positionDownloadTray` | — | `catalogue, downloadToggle, downloadTray, downloadsPanel, library` | — | `downloadTray` |
| 4625:39 | 1 | `map callback` | 4615:5 | — | — | — |
| 4625:84 | 2 | `filter callback` | 4615:5 | `rect` | — | — |
| 4627:19 | 1 | `sort callback` | 4615:5 | — | — | — |
| 4643:46 | 15 | `addEventListener "keydown" callback` | — | `closeDownloads, downloadsPanel, queue, setDownloadPanel` | — | — |
| 4658:51 | 3 | `addEventListener "focusout" callback` | — | `downloadTray, setDownloadPanel` | — | — |
| 4665:53 | 3 | `addEventListener "transitionend" callback` | — | `positionDownloadTray` | — | — |
| 4674:25 | 1 | `clearSearch` | — | `query, resetSearch` | — | `query` |
| 4675:43 | 11 | `addEventListener "click" callback` | — | `clearSearch, closeSeries, preview, query, seriesView, toolbar` | — | — |
| 4686:42 | 10 | `addEventListener "keydown" callback` | — | `clearSearch, query, toolbar` | — | `query` |
| 4696:43 | 7 | `addEventListener "abort" callback` | — | `downloadPanelRequest, searchRequest, searchTimer, seriesView, toolbar` | — | `downloadPanelRequest, searchRequest, toolbar` |
| 4707:26 | 2 | `queueVisible` | — | `active, host, library, pendingAudioJobs, session` | — | — |
| 4709:5 | 11 | `audioJobSlot` | — | `audioJobItems, updateAudioJobSlot` | — | `audioJobItems` |
| 4714:43 | 3 | `addEventListener "focusout" callback` | 4709:5 | — | — | — |
| 4714:64 | 3 | `queueMicrotask callback` | 4714:43 | `slot, updateAudioJobSlot` | — | — |
| 4720:5 | 50 | `updateAudioJobSlot` | — | `audioJobItems, audioJobs` | — | — |
| 4730:49 | 2 | `filter callback` | 4720:5 | `Name, direct, running` | — | — |
| 4732:47 | 1 | `some callback` | 4720:5 | `Name` | — | — |
| 4734:76 | 1 | `map callback` | 4720:5 | — | — | — |
| 4753:54 | 7 | `audioJobResults callback` | 4720:5 | `call, scheduleDownloads` | — | — |
| 4770:5 | 4 | `scheduleDownloads` | — | `queueTimer, queueVisible, updateDownloads` | `queueTimer` | — |
| 4774:5 | 5 | `refreshDownloadsAfterGrab` | — | `scheduleDownloads` | `refreshAfterGrabAt` | — |
| 4779:30 | 1 | `runningDownloads` | — | `downloadItems` | — | — |
| 4781:5 | 6 | `dismissedAudioJobs` | — | `dismissedAudioKey` | — | — |
| 4784:54 | 1 | `filter callback` | 4781:5 | — | — | — |
| 4787:5 | 146 | `renderDownloadQueue` | — | `audioJobs, browse, closeDownloads, dismissedAudioJobs, downloadCount, downloadPercent, downloadRemaining, downloadRowNumber, downloadRows, downloadToggle, downloadTray, downloadsPanel, homeReady, pendingCards, positionDownloadTray, preferenceViewer, queue, refreshHome, releaseSeason, renderHome, runningDownloads, seriesView, setDownloadPanel, submit, trackedDownloads` | `downloadRowNumber` | `downloadCount, downloadRows, downloadToggle, downloadTray, queue` |
| 4788:51 | 1 | `filter callback` | 4787:5 | — | — | — |
| 4789:65 | 1 | `map callback` | 4787:5 | — | — | — |
| 4790:43 | 1 | `map callback` | 4787:5 | — | — | — |
| 4796:61 | 1 | `some callback` | 4787:5 | — | — | — |
| 4802:66 | 1 | `find callback` | 4787:5 | — | — | — |
| 4807:61 | 14 | `button callback` | 4787:5 | `addAudio, downloadPanelRequest, downloadsPanel, feedback, job, open, withinMovieLoad` | — | `feedback, open` |
| 4813:56 | 1 | `withinMovieLoad callback` | 4807:61 | `job, request` | — | — |
| 4823:50 | 6 | `button callback` | 4787:5 | `dismissedAudioJobs, dismissedAudioKey, job, renderDownloadQueue` | — | — |
| 4824:58 | 1 | `filter callback` | 4823:50 | `audioJobs` | — | — |
| 4824:79 | 1 | `some callback` | 4824:58 | `id` | — | — |
| 4837:56 | 1 | `some callback` | 4787:5 | `shown` | — | — |
| 4858:41 | 7 | `button "" callback` | 4787:5 | `downloadPanelRequest, homeStatus, open, openDownloadedTitle, row` | — | `homeStatus, open` |
| 4903:53 | 1 | `find callback` | 4787:5 | `shown` | — | — |
| 4924:42 | 1 | `reduce callback` | 4787:5 | `downloadPercent` | — | — |
| 4929:93 | 1 | `some callback` | 4787:5 | — | — | — |
| 4931:71 | 1 | `some callback` | 4787:5 | — | — | — |
| 4933:5 | 65 | `updateDownloads` | — | `audioJobs, boundedCall, browseShelves, checkingQueue, current, downloadItems, downloadPercent, homeStatus, library, life, pendingAudioJobs, pendingCards, player, queueEntry, queueVisible, refreshAfterGrabAt, renderDownloadQueue, results, runningDownloads, saveDownloads, scheduleDownloads, seriesView, trackedDownloads, updateAudioJobSlot, updateCardDownload, updateReleaseProgress` | `audioJobs, checkingQueue, downloadItems, refreshAfterGrabAt` | `homeStatus, pendingAudioJobs, seriesView` |
| 4961:46 | 1 | `filter callback` | 4933:5 | — | — | — |
| 4975:49 | 1 | `flatMap callback` | 4933:5 | — | — | — |
| 4993:49 | 1 | `some callback` | 4933:5 | `downloadPercent, queueEntry` | — | — |
| 4994:45 | 1 | `some callback` | 4933:5 | — | — | — |
| 4998:29 | 1 | `queueVisibility` | — | `scheduleDownloads` | — | — |
| 5002:43 | 1 | `addEventListener "abort" callback` | — | `queueObserver, queueTimer` | — | — |
| 5012:88 | 1 | `button callback` | — | `query` | — | `query` |
| 5035:54 | 3 | `accept` | — | — | — | — |
| 5042:50 | 3 | `addEventListener "blur" callback` | — | `resumeShelf` | — | `resumeShelf` |
| 5046:75 | 1 | `accept` | — | — | — | — |
| 5049:21 | 1 | `accept` | — | — | — | — |
| 5056:16 | 1 | `focus` | — | `browse` | — | — |
| 5063:27 | 1 | `requestAnimationFrame callback` | — | `active, homeReady, homeStatus` | — | `homeStatus` |
| 5068:22 | 1 | `heroName` | — | — | — | — |
| 5069:25 | 1 | `hasBackdrop` | — | `backdropSources` | — | — |
| 5069:60 | 1 | `some callback` | 5069:25 | — | — | — |
| 5070:25 | 1 | `heroVisible` | — | `active, browse, featured, library, movieUi` | — | — |
| 5072:28 | 2 | `canPreviewHero` | — | `featured, heroChoice, heroSlide, heroVisible, preview, quietMotion` | — | — |
| 5074:5 | 13 | `resetHeroTrailer` | — | `heroTrailer, trailerLoad, trailerTimer` | `heroTrailer, trailerLoad, trailerTimer` | `heroTrailer, trailerLoad` |
| 5087:5 | 49 | `scheduleHeroTrailer` | — | `canPreviewHero, heroSlide, resetHeroTrailer, trailerAttempt, trailerLoad, trailerTimer` | `trailerTimer` | — |
| 5090:35 | 45 | `setTimeout callback` | 5087:5 | `canPreviewHero, currentConnection, heroPick, heroSlide, heroTrailer, localTrailerFor, mediaUrl, noteLookupFailure, scheduleHero, seriesCardItem, trailerLoad, tvShelf` | `heroTrailer, trailerAttempt, trailerLoad, trailerTimer` | — |
| 5095:34 | 1 | `stillCurrent` | 5090:35 | `canPreviewHero, heroSlide, signal, slide` | — | — |
| 5101:79 | 1 | `find callback` | 5090:35 | `title` | — | — |
| 5111:32 | 1 | `finish` | 5090:35 | `heroTrailer, media, resetHeroTrailer, scheduleHero` | — | — |
| 5112:32 | 5 | `failed` | 5090:35 | `finish, heroTrailer, media, note` | — | — |
| 5120:51 | 1 | `addEventListener "playing" callback` | 5090:35 | `media, stillCurrent` | — | `media` |
| 5136:5 | 10 | `heroActivity` | — | `heroTrailer, lastHeroInput, resetHeroTrailer, scheduleHero, trailerLoad, trailerTimer` | `lastHeroInput` | — |
| 5147:5 | 9 | `preloadHero` | — | `backdropSources, heroPreload, movieBackdrop, scheduleHero` | `heroPreload` | — |
| 5151:35 | 1 | `anonymous` | 5147:5 | — | `settle` | — |
| 5157:5 | 8 | `finishHeroFade` | — | `heroFade, outgoingSlide` | `heroFade, outgoingSlide` | `heroFade, outgoingSlide` |
| 5166:5 | 6 | `cancelHeroRotation` | — | `heroRotation` | `heroRotation` | `heroRotation` |
| 5173:5 | 35 | `scheduleHero` | — | `active, cancelHeroRotation, featured, finishHeroFade, heroChoice, heroHovered, heroInterval, heroItems, heroPager, heroRotation, heroTrailer, heroVisible, preloadHero, quietMotion, renderHero, scheduleHero, scheduleHeroTrailer` | `heroPreload, heroRotation` | `heroRotation` |
| 5198:43 | 1 | `findIndex callback` | 5173:5 | `heroPick, titleKey` | — | — |
| 5209:5 | 20 | `chooseHero` | — | `cancelHeroRotation, heroChoice, heroItems, heroName, heroPick, heroSlide, heroStatus, heroVisible, preloadHero, quietMotion, renderHero, scheduleHero, titleKey` | `heroChoice, heroPreload` | `heroStatus` |
| 5210:37 | 1 | `find callback` | 5209:5 | `key, titleKey` | — | — |
| 5218:41 | 1 | `find callback` | 5209:5 | `key, titleKey` | — | — |
| 5239:41 | 5 | `addEventListener callback` | — | `scheduleHero` | `heroHovered` | — |
| 5246:43 | 4 | `addEventListener "focusout" callback` | — | — | — | — |
| 5246:64 | 4 | `queueMicrotask callback` | 5246:43 | `heroItems, heroPick, heroSlide, heroVisible, renderHome, scheduleHero` | — | — |
| 5250:43 | 5 | `addEventListener "abort" callback` | — | `heroObserver, scheduleHero` | `heroChoice, heroPreload` | — |
| 5256:5 | 10 | `backgroundFor` | — | `preferenceViewer` | — | — |
| 5267:5 | 3 | `isFavorite` | — | `favoriteShelf` | — | — |
| 5268:41 | 1 | `some callback` | 5267:5 | `title` | — | — |
| 5270:5 | 3 | `markFavorite` | — | — | — | — |
| 5273:5 | 46 | `favoriteAction` | — | `heartPath, isFavorite, markFavorite` | — | — |
| 5275:37 | 37 | `button "" callback` | 5273:5 | `active, browseShelves, card, favorite, favoriteShelf, id, library, markFavorite, message, original, renderHome, request, savingFavorite, title, titleKey` | `savingFavorite` | `favorite, favoriteShelf, message, original, title` |
| 5293:66 | 1 | `filter callback` | 5275:37 | `id` | — | — |
| 5320:5 | 54 | `renderHome` | — | `browse, browseShelves, cancelHeroRotation, empty, favoriteShelf, featured, genreRetry, genreShelves, heroItems, heroPager, heroPick, heroSlide, movieUi, moviesShelf, pendingCards, placeBrowseCards, recentShelf, renderHero, resumeShelf, scheduleHero, seriesView, titleKey, tvShelf, updateHeroPager` | `heroItems, heroPick, heroSlide` | `browse, empty, featured, heroPager, heroSlide` |
| 5323:47 | 1 | `find callback` | 5320:5 | `progressOf` | — | — |
| 5326:87 | 1 | `flatMap callback` | 5320:5 | — | — | — |
| 5327:34 | 1 | `unlistedBackdrop` | 5320:5 | `candidates, hasBackdrop, titleKey` | — | — |
| 5339:78 | 1 | `some callback` | 5320:5 | — | — | — |
| 5349:50 | 1 | `map callback` | 5320:5 | `heroName, titleKey` | — | — |
| 5354:51 | 13 | `map callback` | 5320:5 | `heroName, titleKey` | — | — |
| 5356:40 | 1 | `button "" callback` | 5354:51 | `chooseHero, key` | — | — |
| 5368:56 | 1 | `find callback` | 5320:5 | `focused` | — | — |
| 5375:5 | 11 | `updateHeroPager` | — | `cancelHeroRotation, heroPager` | — | — |
| 5377:54 | 1 | `find callback` | 5375:5 | `heroPick, titleKey` | — | — |
| 5387:5 | 104 | `renderHero` | — | `backgroundFor, continueMenu, detailsPath, favoriteAction, favoriteStatus, featured, finishHeroFade, heroFade, heroName, heroSlide, isFavorite, movieBackdrop, outgoingSlide, playAction, playPath, preferenceViewer, preview, progressOf, resetHeroTrailer, resumeShelf, seriesCardItem, setTitleLogo, titleFacts, titleKey, tvShelf, updateHeroPager` | `heroFade, heroPick, heroSlide, outgoingSlide` | `featured, heroFade, heroSlide, outgoingSlide` |
| 5389:76 | 1 | `find callback` | 5387:5 | `title` | — | — |
| 5394:36 | 1 | `some callback` | 5387:5 | `pick, titleKey` | — | — |
| 5430:77 | 1 | `some callback` | 5387:5 | `pick, titleKey` | — | — |
| 5433:73 | 1 | `continueMenu callback` | 5387:5 | `details, openSeries, pick, title` | — | — |
| 5436:34 | 1 | `button "" callback` | 5387:5 | `details, openSeries, pick, title` | — | — |
| 5489:60 | 1 | `find callback` | 5387:5 | `focusClass` | — | — |
| 5491:5 | 30 | `loadGenres` | — | `active, genreOutage, genreRetry, genreShelves, genresLoaded, isShortMovie, moviesShelf, progressOf, request, resumeShelf, session, titleTypes, tvShelf` | `genreShelves, genresLoaded` | `genreOutage` |
| 5497:114 | 1 | `map callback` | 5491:5 | `titleKey` | — | — |
| 5506:61 | 1 | `filter callback` | 5491:5 | — | — | — |
| 5506:86 | 1 | `map callback` | 5491:5 | — | — | — |
| 5507:27 | 1 | `sort callback` | 5491:5 | `watched` | — | — |
| 5508:42 | 4 | `map callback` | 5491:5 | `browse, fields, life, shelf, titleTypes` | — | — |
| 5510:29 | 1 | `accept` | 5508:42 | — | — | — |
| 5510:55 | 1 | `some callback` | 5510:29 | `name` | — | — |
| 5516:48 | 1 | `map callback` | 5491:5 | `bounded, quiet` | — | — |
| 5521:5 | 5 | `refreshGenres` | — | `active, life, renderHome, withinMovieLoad` | — | — |
| 5522:31 | 1 | `withinMovieLoad callback` | 5521:5 | `loadGenres` | — | — |
| 5526:26 | 4 | `reloadResume` | — | `life, seriesView, withinMovieLoad` | — | — |
| 5527:25 | 1 | `withinMovieLoad callback` | 5526:26 | `resumeShelf` | — | `resumeShelf` |
| 5527:97 | 1 | `then callback` | 5526:26 | `active, renderHome` | — | — |
| 5530:5 | 41 | `refreshHome` | — | `active, browse, customiseHome, downloadTray, entryFocus, homeBudget, homeReady, homeStatus, host, life, loadingHome, openCustomise, placeBrowseCards, preferenceViewer, query, renderHome, skeleton, submit, withinMovieLoad` | `homeReady, loadingHome` | `browse, homeStatus, query, skeleton, submit` |
| 5534:35 | 14 | `withinMovieLoad callback` | 5530:5 | `collectionsShelf, favoriteShelf, moviesShelf, quiet, recentShelf, resumeShelf, seriesView, tvShelf, updateDownloads` | — | — |
| 5536:26 | 1 | `map callback` | 5534:35 | `bounded, quiet` | — | — |
| 5536:81 | 9 | `then callback` | 5534:35 | `bounded, loadGenres, moviesShelf, placeBrowseCards, quiet, tvShelf` | — | — |
| 5540:75 | 1 | `filter callback` | 5536:81 | — | — | — |
| 5542:59 | 1 | `map callback` | 5536:81 | `bounded, quiet` | — | — |
| 5571:28 | 1 | `refreshOnFocus` | — | `homeReady, library, refreshHome` | — | — |
| 5572:38 | 4 | `addEventListener "focus" callback` | — | `queueVisibility, refreshOnFocus` | — | — |
| 5578:50 | 1 | `button callback` | — | `customiseHome, openCustomise` | — | — |
| 5587:25 | 5 | `rowSections` | — | `collectionsShelf, favoriteShelf, genreShelves, moviesShelf, recentShelf, resumeShelf, tvShelf` | — | — |
| 5590:34 | 1 | `map callback` | 5587:25 | — | — | — |
| 5592:5 | 9 | `rebuildResumeCards` | — | `card, placeBrowseCards, resumeShelf, titleKey` | — | `resumeShelf` |
| 5602:5 | 16 | `applyHomeLayout` | — | `appliedCards, browse, genreRetry, movieUi, rebuildResumeCards, resumeShelf, rowSections` | `appliedCards` | `browse, resumeShelf` |
| 5605:45 | 1 | `flatMap callback` | 5602:5 | `sections` | — | — |
| 5618:17 | 5 | `uiChanged` | — | `applyHomeLayout, customiseHooks, homeReady, renderHome` | — | — |
| 5624:60 | 1 | `ui` | — | `movieUi` | — | — |
| 5624:90 | 1 | `currentNotice` | — | `uiNotice` | — | — |
| 5627:30 | 1 | `then callback` | — | `active, adoptUi` | — | — |
| 5632:41 | 61 | `addEventListener "keydown" callback` | — | `browse, customiseHome, downloadToggle, downloadTray, results, seriesView` | — | — |
| 5644:68 | 1 | `find callback` | 5632:41 | — | — | — |
| 5655:22 | 11 | `flatMap callback` | 5632:41 | `navigate` | — | — |
| 5656:76 | 1 | `filter callback` | 5655:22 | — | — | — |
| 5671:40 | 1 | `findIndex callback` | 5632:41 | `current` | — | — |
| 5682:35 | 2 | `reduce callback` | 5632:41 | `x` | — | — |
| 5693:5 | 13 | `stepBack` | — | `closePlayback, closeSeries, closingPlayback, host, player, playerItem, resumeRequest, seriesView` | — | `resumeRequest` |
| 5708:28 | 6 | `armBrowserBack` | — | — | — | — |
| 5717:45 | 11 | `addEventListener "popstate" callback` | — | `active, armBrowserBack, awaitingRelease, publishNavigation, stepBack` | `awaitingRelease, previousScrollRestoration` | — |
| 5729:66 | 49 | `restoreNavigation` | — | `active, browse, clear, closePlayback, closeSeries, homeLoad, library, openPerson, openSeries, play, playerItem, preview, query, resetSearch, resumeRequest, scrollHost, seriesView, setDownloadPanel` | — | `query, resumeRequest, scrollHost` |
| 5748:56 | 1 | `find callback` | 5729:66 | `route` | — | — |
| 5751:19 | 1 | `find callback` | 5729:66 | `personKey` | — | — |
| 5767:81 | 2 | `find callback` | 5729:66 | `route` | — | — |
| 5777:19 | 22 | `close` | — | `active, app, current, leavePlayer, life, preview, previousScrollRestoration, reports, resumeRequest, session, stop` | `active` | `life, resumeRequest` |
| 5786:49 | 4 | `addEventListener "popstate" callback` | 5777:19 | `previousScrollRestoration` | — | — |

</details>

## clients/FamilyHub.App/wwwroot/movie-player-ui.js

- `movie-player-ui.js` (~290 lines): Keep `buildPlayerUi(ctx)`, the public exports and methods returned to the playback controller, stylesheet loading, base control construction and ordered attachment.
- `movie-player-dom.js` (~175 lines): Move icons and DOM helpers, time/byte formatting and range-tip placement. Re-export public helpers through the entry.
- `movie-player-overlays.js` (~275 lines): Move segment skip, next-episode countdown/card, start guide, failure feedback and pause screen (348–506, 1134–1193). Preserve guard conditions and notification timers.
- `movie-player-sheets.js` (~340 lines): Move sheet creation, transport between sheets, track list and selector synchronization, roving focus and playback-info dialog (507–738, 884–918, 1036–1071).
- `movie-player-track-settings.js` (~300 lines): Move subtitle style, sound/device controls, timing stepper, resets and subtitle state messages (739–883, 929–1035 and sound-specific control wiring).
- `movie-player-captions.js` (~145 lines): Move cue text cleanup, sound-description filtering, placement and timing updates (101–127, 1223–1293).
- `movie-player-seek.js` (~235 lines): Move seek and chapter strip, scrubbing, previews and seek tip (1294–1424 plus chapter setters).
- `movie-player-input.js` (~360 lines): Move idle watching, pointer/touch gestures, flyout timing, keyboard/remote input, fullscreen synchronization and focus navigation (128–181, 1072–1133, 1194–1222, 1425 onward). Keep `watchPlayerIdle` exported through the entry.

Shared state: Pass the existing `ctx` fields and specific UI nodes. Sheets own `openSheet` and the restore target. Seek owns `dragging` and preview state. Overlay code owns `nextEpisode` and segments. Transport, input and overlays currently change media time/play/rate and visibility. Keep those actions on common callbacks and preserve `signal` cleanup. Keep the existing sound engine and seek math.
Tests: `node tests/movies_player.cjs`, `node tests/movies_customise_player.cjs`, `node tests/movies_tracks.cjs`, `node tests/movies_subtitles.cjs`, `node tests/movies_sdh_delay.cjs`, `node tests/movies_sound.cjs` and `node tests/movies_episodes.cjs`. Preserve the direct imports and the assertion for the loaded `/movie-player.css` link. Gaps include real remotes, screen readers and native fullscreen during track-sheet teardown.
Order: Extract helpers and cues, then overlays and seek. Move sheets and track settings as a pair, then input/focus wiring. Keep the CSS split independent.
Risk: High. Event order affects double tap, held remote keys, Escape/Back, seek, idle and focus. Preserve initial focus and physical-device input semantics.

## clients/FamilyHub.App/wwwroot/app.js

- `app.js` (~140 lines): Keep creation of `window.familyhub`, basic focus/view methods and explicit registration of the feature groups before Blazor starts.
- `app-recovery.js` (~210 lines): Move startup/error/reload, update polling, native-active and health hooks, and privacy-limited feedback collection (roughly 50–205, 755–763, 1193–1199 plus related startup handlers).
- `app-window-appearance.js` (~235 lines): Move native caption metrics, fullscreen bridge, theme application, panel skies and sidebar resize (roughly 206–372 and 484–508).
- `app-dialogs-focus.js` (~350 lines): Move dialog stacking, animation, opener/successor focus, drag and keyboard handlers, shared focus helpers and popup dismissal (373–446, 733–742, 790–809, 872–956, and 1020–1122 as applicable).
- `app-playlists-library.js` (~305 lines): Move image import/clipboard/crop, playlist collection persistence, transitions, observers, row focus, artwork tint, shelf stepping and search paging (333–341, 447–483, 509–574, 764–787, 854–863, 1123–1192).
- `app-music-player.js` (~240 lines): Move seek bindings, lyric following, title measurement, mini-player swipes and remote playback clock (575–732, 957–1019, 1200–1217).
- `app-activity-focus.js` (~110 lines): Move stats/chart focus, Online now focus capture/restore, leaderboard animation and delayed section reveal (743–754, 810–853, 864–871 plus related handlers).

Shared state: Register feature functions against the single `window.familyhub` used by Blazor. Preserve its method names, readiness and same-document listeners. Keep `lastFocusId` and dialog stack under the focus owner with read/actions for native lifecycle handlers. Keep `chromeHeader`, `chromeObserver`, `chromeRequest` and caption measurements in chrome. Error handling and lifecycle share `nativeActive` and reload state. Preserve the feedback allowlist and metadata boundaries.
Tests: `node tests/app_switcher_navigation.cjs`, `node tests/settings_shell.cjs`, `node tests/error_screen.cjs`, `node tests/update_fullscreen.cjs`, `node tests/startup_zoom.cjs`, `node tests/native_seek_localized.cjs`, `node tests/native_feedback.cjs`, `node tests/music_player_bar.cjs`, `node tests/music_playlist_focus.cjs`, `node tests/music_stats_focus.cjs`, `node tests/music_home_polish.cjs` and `node tests/remote_bar.cjs`. Browser fixtures that inline app.js need the same registration order as `index.html`. Point source-slicing VM tests at the moved functions or exercise their public registration. Gaps include real WebView startup, caption drag and fullscreen exit on Windows scaling settings.
Order: Establish classic-script registration in explicit script order, with callbacks initialized at their original points and before Blazor startup. Move remote clock, activity and playlist helpers first, then player and dialog code, then chrome and recovery. Update paired fixtures with each extraction.
Risk: High. A switch to deferred initialization can race WebView startup. DOM listeners and Blazor identifiers are part of the effective public interface.

## clients/FamilyHub.App/wwwroot/files.js

- `files.js` (~390 lines): Keep `openFiles`, interop and path helpers, screen lifetime, actions/progress and folder navigation (104–215, 393–442 and terminal wiring). Preserve `progress`, `showHome` and `close`.
- `files-list.js` (~315 lines): Move file visuals, tab/crumb and tile rendering, filtering/sorting, selection, grid/list state, thumbnail queue and arrow focus (9–103 as applicable, 216–392 and 443–461).
- `files-actions.js` (~245 lines): Move context menu, sheet focus/validation and create/rename/delete actions (462–663).
- `files-preview-transfer.js` (~135 lines): Move file preview, download and object URL lifetime (664–760) with the existing blob conversion.
- `files-share.js` (~110 lines): Move share sheet and Your links list/revocation (771 onward through the end of link actions).

Shared state: Pass the existing `call`, navigation snapshot, `life.signal`, selection methods and status/focus targets. Listing and navigation currently both affect selection, entries and rerender timing. Keep generation counters with navigation and reset selection through the list owner. Menu and sheet are shared across preview, delete and sharing. Give the actions owner responsibility for opening and closing them. Preserve path encoding, folder conflict handling, stale response protection, destructive confirmation and object URL cleanup.
Tests: `node tests/files_view.cjs` and `node tests/outage_states.cjs`. Check shared/private folders, preview/download, upload progress, selection, delete/rename conflicts and link revocation. Gaps include real native picker/cancel, concurrent navigation during transfers, recursive delete and large file/save behavior beyond fixtures.
Order: Move preview and links with existing sheet callbacks first, then menus and mutation sheets. Split list and thumbnail cleanup together so `close` can still cancel and revoke.
Risk: Medium. An old listing or thumbnail completing after navigation can surface stale content. Keep acting-folder snapshots and exact server payloads for all mutations.

## clients/FamilyHub.App/wwwroot/movie-releases.js

- `movie-releases.js` (~330 lines): Keep `buildReleaseSearch`, its public result controller and existing re-exports. Retain search setup, load/apply sequencing, ordering, counters/status and stale guards (392–473, 541–578, 816–943 and orchestration).
- `movie-release-metadata.js` (~305 lines): Move title parsing, quality scoring, audio and rating data, display labels, statistics and download ETA (1–291 as applicable). Preserve existing exports and keep `applyPicks` calling `pickReleases` from `movie-picks.js`.
- `movie-release-rows.js` (~270 lines): Move row artwork loading and `renderRow` (579–815), with disclosure, artwork, row identity and download actions.
- `movie-release-filters.js` (~100 lines): Move `filterRows`, `applyPicks` and the guide/disclosure updates (474–540), preserving picked and full-list ordering.
- `movie-release-download-options.js` (~120 lines): Move `downloadOptions` (292–391), including preferences, disabled state, confirm, retry and opener focus.

Shared state: Result setup and paging share current rows, matching title identity, active filters, visible counts and request revisions with filter and render callbacks. Keep the controller as writer for new pages and identity, with filters driving visibility through the same row collection. Pass the original row, preferences, save and download callbacks to the options sheet. Preserve the existing release model and text rendering.
Tests: `node tests/movie_release_quality.cjs`, `node tests/movie_picks.cjs`, `node tests/movies_rating_badge.cjs`, `node tests/movies_releases.cjs`, `node tests/movies_release_layout.cjs`, `node tests/movies_youtube.cjs` and `node tests/movies_download_flow.cjs`. Keep the old module URL/export names used by tests. Gaps include live-provider pagination and queued download preferences under overlapping requests.
Order: Extract parsing/formatting and the confirmation sheet first, then row rendering, then filters with the existing controller.
Risk: Medium. Filter and pick counts, result identity, quality labels and opener focus depend on the same row instances and update order.

## music_web/static/app.js

- `app.js` (~175 lines): Keep bootstrap in template order. Install feature handlers and start initial view, library, device registration and media setup at the existing lifecycle points.
- `music-client.js` (~130 lines): Move CSRF-protected `api`, notices and shared DOM, artwork and source identity helpers from the first 110 lines and `sourceKey`. Keep safe text insertion, same-origin artwork checks and login recovery.
- `music-search-library.js` (~345 lines): Move search rows, result rendering, debounce/version/abort/paging, navigation, genre lookup and saved library (111–188, 1127–1272 and 1377–1424 as applicable).
- `music-playback-selection.js` (~290 lines): Move `listen`, `playHere`, failure/notice flow and saved playback status (190–220, 539–687 and their retry bindings). Keep request generation and selected-track commit together.
- `music-playback-media.js` (~320 lines): Move audio element/WebAudio setup, HLS attachment and teardown, load, fallback, pause and deck events (223–226, 238–241, 250–401 and 442–538).
- `music-playback-transport.js` (~215 lines): Move playing-state decoration, now playing, transport and seek/volume/repeat UI, Media Session and listening-history sampling (407–441, 1273–1376, 1425–1443 and title measurement). Use the existing recommendation/history helper.
- `music-queue.js` (~320 lines): Move row actions, queue/timeline state, recommendation and shuffle, advance/previous and discovery (227–234, 688–733, 853–1012). Route manual queue edits from search through these actions.
- `music-queue-preparation.js` (~165 lines): Move upcoming preparation/preload, planned job transitions, cancellation and job polling (734–852), keeping preparation generation aligned with queue reconciliation.
- `music-playback-crossfade.js` (~150 lines): Move `checkBlend` (1013–1126) and fade state. Keep handover/commit in one path with the existing deck identities.
- `music-device-session.js` (~265 lines): Move device IDs, sequence/queue snapshots, heartbeat, check-in, control acknowledgements and lifecycle resync (1444–1610 and 1987–2019 as applicable).
- `music-device-handoff.js` (~270 lines): Move staged commands, media readiness and handoff commit/cancel (1611–1756 and 1845–1962). Keep deduplication and timeout handling.
- `music-device-controls.js` (~155 lines): Move the remote panel/progress and device picker/control listeners (1757–1844 and 1963–1986). Consume session and handoff actions.

Shared state: Keep the original track, queue-entry, job and handoff records. Selection, crossfade and handoff currently write `deckIndex`, `currentTrack`, `currentJob`, `wantPlayback` and request generation. Centralize updates in playback's existing transitions and share the two stable media elements. Queue owns `queue`, `prepared` and history and exposes the existing reconciliation actions to selection, manual additions and promotion. Device session owns heartbeat, acknowledgements and revision state. Handoff writes ownership and invalidates pending local playback through the session and playback actions. Keep search/pagination versions and genre state in their feature.
Tests: `node tests/music_browser.cjs`, `node tests/music_search_flow.cjs`, `node tests/music_search_partial.cjs`, `node tests/music_selection.cjs`, `node tests/music_playback_retry.cjs`, `node tests/music_recovery.cjs`, `node tests/music_saved_state.cjs`, `node tests/music_similar.cjs` and `node tests/music_device_handoff.cjs`. Move the selection VM fixture off source slicing of app.js as part of extracting `related` and `shuffled`. Gaps include device sleep/wake, hardware output, Safari autoplay and overlapping handoff/crossfade across real devices.
Order: Extract client/DOM helpers, search and library, then view/transport and queue. Isolate preparation and selection before moving crossfade and playback media. Finish with device session, handoff and controls. Keep the template's current deferred startup order relative to HLS, notices and recommendations, with explicit ordered initialization.
Risk: High. Startup order, mobile audio unlock, retained element identities, stale job rejection, and single-device playback ownership depend on cancellation and commit order.

## music_web/static/shell.css

- `shell.css` (~6 lines): Shared public stylesheet entry in Flask and the MAUI link.
- `shell-foundation.css` (~373 lines): Lines 1–373, base tokens, global controls, shell navigation and main typography.
- `shell-library.css` (~355 lines): Lines 374–728, headings, library and song rows, status, queue, and device bar through `#handoff-message`.
- `shell-player.css` (~292 lines): Lines 729–1020, now-playing, player controls and desktop/tablet adjustments.
- `shell-responsive.css` (~468 lines): Lines 1021–1488, phone player and layout, reduced motion, search, interaction and final theme overrides.

Shared state: Root variables and body view/theme markers, shell/player DOM, late media overrides and native styles based on the same cascade. JavaScript controls view and playback state. Responsive and late polish blocks override earlier rules.
Tests: `node tests/music_browser.cjs`, `node tests/music_home_polish.cjs`, `node tests/music_panel_themes.cjs`, `node tests/music_phone_playback.cjs`, `node tests/music_playlist_metadata.cjs`, `node tests/music_quality_menu.cjs` and `node tests/update_screen.cjs`. Gaps include installed MAUI asset delivery and full responsive/cascade parity outside fixture views.
Order: Import foundation → library → player → responsive. Link/copy the four parts beside `wwwroot/shell.css` in the MAUI project as well as serving them under Flask static. Update fixture routes, including `movies_fixture.cjs`, that route only `shell.css` to shared assets. For tests that inline concatenated CSS, load the linked entries or recursively inline the parts at their original position.
Risk: Medium-high. A missing packaged part silently removes styles from native and Movies fixtures, and late phone/motion overrides affect several views.

## clients/FamilyHub.App/wwwroot/app-native.css

- `app-native.css` (~6 lines): MAUI native-shell stylesheet entry.
- `app-native-chrome.css` (~217 lines): Lines 1–217, native framing, errors, connection, navigation, themes and interaction defaults.
- `app-native-library.css` (~227 lines): Lines 218–444, profile/settings surface, playback/search, playlist headings and early layout overrides.
- `app-native-settings.css` (~295 lines): Lines 445–739, settings shell, Trakt and crossfade settings, playlist editor and later picker/stats rules.
- `app-native-overlays.css` (~264 lines): Lines 740–1003, picker/row menus, transport feedback and late overlay/layout overrides.

Shared state: Inherits `shell.css` CSS variables and navigation/player classes. Native bridge writes caption insets and fullscreen/layout markers. Later blocks override earlier controls and downstream styles depend on the current order.
Tests: `node tests/settings_shell.cjs`, `node tests/app_switcher.cjs`, `node tests/music_phone_playback.cjs`, `node tests/music_panel_themes.cjs`, `node tests/music_home_polish.cjs`, `node tests/hub_visual.cjs` and `node tests/update_fullscreen.cjs`. Gaps include real WebView2 caption scales and device safe areas.
Order: Import chrome → library → settings → overlays. Keep the entry after `shell.css`; share fixture asset routing/inline loading changes with the shell split where applicable.
Risk: Medium. Preserve caption offsets, phone input sizing, focus rings and later settings/player specificity.

## clients/FamilyHub.App/wwwroot/movies-continue.css

- `movies-continue.css` (~5 lines): Ordered entry in `movies.css`.
- `movies-continue-cards.css` (~259 lines): Lines 1–259, Continue cards and menus, screen entry, hero resume action and early detail overrides.
- `movies-continue-details.css` (~179 lines): Lines 260–438, series grid/cast, seasons, loading and motion safeguards.
- `movies-continue-responsive.css` (~285 lines): Lines 439–723, TV/hero control sizing, rating chips, later responsive details, related shelves, playback notice and person page.

Shared state: Inherit movie tokens, card and view classes, and `data-effects`. Continue variants and later rules override selectors shared with cards, title pages and hero. Preserve the same CSS custom properties and media conditions.
Tests: `node tests/movies_continue_series.cjs`, `node tests/movies_home_layout.cjs`, `node tests/movies_customise.cjs`, `node tests/movies_series_page.cjs` and `node tests/movies_visual.cjs`. Keep direct `/movies.css` linking. Gaps include TV remote focus/scroll and real hybrid touch/pointer layouts.
Order: Import cards → details → responsive; keep this entry between `movies-cards.css` and `movies-title-pages.css`.
Risk: Medium. Rule order controls responsive card sizing, low-motion behavior and series pane geometry.

## clients/FamilyHub.App/wwwroot/movies-title-pages.css

- `movies-title-pages.css` (~4 lines): Ordered entry in `movies.css`.
- `movies-title-content.css` (~381 lines): Lines 1–381, library/person shelves, title art and release rows through expanded player viewport anchoring.
- `movies-title-downloads.css` (~255 lines): Lines 382–636, confirmation dialog, download transitions/status and late details/reduced-motion overrides.

Shared state: Uses movie target, palette and effects variables, and title/release/download markers emitted by the existing JS. Download and viewport rules override earlier title and release rules.
Tests: `node tests/movies_film_page.cjs`, `node tests/movies_series_page.cjs`, `node tests/movies_release_layout.cjs`, `node tests/movies_download_flow.cjs` and `node tests/movies_episodes.cjs`. Keep direct `/movies.css` linking. Gaps include same-tab episode fullscreen in real WebViews and person view layout on TV.
Order: Import content → downloads; keep this entry immediately before `movies-customise.css`.
Risk: Medium. Keep confirmation focus outlines, reduced motion and player expansion overrides at their current precedence.

## clients/FamilyHub.App/wwwroot/movie-player.css

- `movie-player.css` (~4 lines): Ordered entry loaded by `buildPlayerUi`.
- `movie-player-controls.css` (~334 lines): Lines 1–334, player chrome, next/segment overlays, transport, seek and chapter controls including local media queries.
- `movie-player-sheets.css` (~379 lines): Lines 335–713, volume, sheets, subtitle/track settings, overlays and late responsive/reduced-motion overrides.

Shared state: Both files use the same `movie-ui`/surface classes, control target sizes, idle markers and safe-area variables. Late overrides write the final values for short, narrow and TV layouts.
Tests: `node tests/movies_player.cjs`, `node tests/movies_tracks.cjs`, `node tests/movies_sound.cjs`, `node tests/movies_subtitles.cjs` and `node tests/movies_customise_player.cjs`. Preserve dynamic link deduplication and test the linked entry plus successful requests for both parts. Gaps include first-open style flash and physical phone rotation/safe areas.
Order: Import controls → sheets; keep the lazy URL and link timing. Exercise first open and reopen before splitting UI JavaScript.
Risk: Medium. Missing or delayed rules affect focus visibility, cue placement and whether controls overlap in fullscreen.

## clients/FamilyHub.App/wwwroot/daily-wordle.css

- `daily-wordle.css` (~4 lines): Entry linked from the native shell.
- `daily-wordle-game.css` (~369 lines): Lines 1–369, board, keyboard, hints, family minis and game motion.
- `daily-wordle-results.css` (~163 lines): Lines 370–532, phone board overrides, explanations, statistics, recap, preview and results.

Shared state: Both parts use `--dw-*` tokens and board/guess markers from Daily Wordle. Late responsive rules override board sizes and controls. Keep the same reduced-motion cascade.
Tests: `node tests/daily_wordle.cjs`, `node tests/wordle_partial_reveal.cjs`, `node tests/wordle_results.cjs` and `node tests/wordle_preview.cjs`. Gaps include real mobile keyboard/safe-area behavior and screen-reader announcements during reveals.
Order: Import game → results. Keep board media rules at the start of the second part and keep the entry in its current place in `index.html`.
Risk: Low. Check keyboard, partially revealed board, phone height and the focus of the explanation dialog.

## Order of work

1. Daily Wordle stylesheet.
2. Movies title pages stylesheet.
3. Movies Continue stylesheet.
4. Movie player stylesheet.
5. Native app stylesheet.
6. Shared music shell stylesheet.
7. Movie release JavaScript.
8. Files JavaScript.
9. Movie player UI JavaScript.
10. Native app JavaScript.
11. Standalone music app JavaScript.
12. Movies JavaScript, with `play` last within that file.

Use the first change to establish flattened rule comparison and entry URL verification for later stylesheets.

- `daily-wordle.css` (~4 lines): Start with this ordered entry to verify the split against its existing shell link.

Shared state: Keep the Wordle tokens, shell link and rule order through the first split.
Tests: Start with `node tests/daily_wordle.cjs` and the Wordle results, preview and partial-reveal suites listed above. Advance one file at a time using its targeted suites and the source-size check. For UI parity, check focus after repeated actions, status announcements and normal/reduced motion on desktop, tablet and phone browser profiles. The coverage ledger records pending checks, including physical devices and screen readers.
