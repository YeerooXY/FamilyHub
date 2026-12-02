# Movies.js Split Plan

## Architecture Note

`clients/FamilyHub.App/wwwroot/movies.js` is a native browser ES module dynamically imported by Blazor (`JS.InvokeAsync<IJSObjectReference>("import", "./movies.js")` in `MoviesView.razor`, `MoviePreferences.razor`, `MovieSettingsSection.razor`, etc.), unlike `app.js` which is loaded via classic `<script>` tags in `clients/FamilyHub.App/wwwroot/index.html` and `tests/fixtures/music-popup-host/Review.razor`.

`movies.js` already imports existing ES modules (`./strings.js`, `./movie-dom.js`, `./movie-customise.js`, `./movie-player-ui.js`, `./movie-audio-ui.js`, `./movie-audio-sync.js`, `./movie-releases.js`, `./service-status.js`). Neither `index.html` nor `Review.razor` loads `movies.js`, so adding ES modules as `<script>` tags there would cause a `SyntaxError`. All new modules stay plain native ES modules (no bundler), reusing `movie-dom.js` and the other existing `movie-*.js` modules.

Inside `openMovies(host, session, app, viewer, homeBudget = 9500)`, a shared mutable context object (`ctx`) holds live session state, DOM containers, and cross-module callbacks. All files are capped at 500 lines or fewer.

## Public Exports Preserved on `movies.js`

1. `formatMovieBytes` (re-exported from `./movie-player-ui.js`)
2. `homeRowIds`, `homeRowNames`, `titleSectionIds` (re-exported from `./movie-preferences.js`)
3. `normalizeMovieUi`, `readMovieUi`, `requestCustomiseHome` (re-exported from `./movie-preferences.js`)
4. `showMovieLoading`, `watchHubDownloads`, `movieQualityEstimates` (re-exported from `./movie-preferences.js`)
5. `shuffledEpisodes`, `movieScreen`, `readMoviePreferences`, `saveMoviePreferences`, `moviePreviewLibrary` (re-exported from `./movie-preferences.js`)
6. `openMovies(host, session, app, viewer, homeBudget = 9500)`

## Modules (20 Files, <= 500 Lines Each)

| File | Responsibility & Key Functions / Exports | Shared `ctx` State / Dependencies |
| --- | --- | --- |
| `movie-preferences.js` | `timeoutSignal`, `loadingShape`, UI customisation schema (`homeRowIds`, `homeRowNames`, `titleSectionIds`, `titleSectionNames`, `normalizeMovieUi`, `readMovieUi`, `saveMovieUi`, `requestCustomiseHome`), `movieLoading`, `showMovieLoading`, `watchHubDownloads`, `movieQualityEstimates`, `shuffledEpisodes`, `movieScreen`, `readMoviePreferences`, `saveMoviePreferences`, `moviePreviewLibrary`, `homeBackgrounds`, `dataLimits`, `preferencesKey`, `downloadPollInterval`, `runningMovieDownloads`, `rememberDownloadActivity` | Pure/top-level helpers (no `ctx`) |
| `movie-helpers.js` | `searchTitle`, `libraryId`, `tmdbIdOf`, `personKeyOf`, `chainImages`, SVG path constants, `quietMotion`, `createBackdropPalette`, `isShortMovie`, `savedPosition`, `progressOf`, `hasResumePosition`, `titleHue`, `plural`, `tmdbAttribution`, `chip`, `titleKey`, `playedAt`, `seriesCardItem`, `lookupTitle`, `newTitle`, `streamsOf`, `videoOf`, `libraryQuality`, `titleFacts`, `renderTitleFacts`, `ratingIcons`, `preloadDetailImages` | Pure/top-level helpers (no `ctx`) |
| `movie-session.js` | `createMovieSession(host, session, app, viewer)` — origin validation, preview library fixtures, `url`, `request`, `mediaUrl`, `withinMovieLoad`, `searchLibrary`, `call`, `boundedCall`, `send`, `note`, `noteLookupFailure`, `localEpisodes`, `seriesEpisodes`, `movieUi` sync (`adoptUi`, `setUiNotice`, `readServerUi`, `saveUi`, `sendUi`), connection tracking (`currentConnection`, `qualityFor`, `connectionChanged`), `backdropPalette`, `playbackNotice` (`clearPlaybackNotice`, `showPlaybackNotice`) | Initializes `ctx`: `host`, `session`, `app`, `viewer`, `preview`, `base`, `mediaBase`, `life`, `active`, `status`, `shelfStatus`, `player`, `library`, `relatedFailures`, `largeBackdrop`, `preferenceViewer`, `movieUi`, `uiNotice`, `customiseHooks`, `uiChanged`, `connectionChanged`, `currentConnection`, `qualityFor`, `getConnectionRevision`, `backdropPalette`, `clearPlaybackNotice`, `showPlaybackNotice`, transport helpers |
| `movie-playback-tracks.js` | `languageCodes`, `SubtitleSearchError`, `preferredTrack`, `trackLanguage`, `textSubtitle`, `bitmapSubtitle`, `filenameStem`, `subtitleRows`, `mediaErrorMessage`, `externalDts`, `labels`, `preparePlaybackTracks(...)` — audio/subtitle `<select>`s, text track mounting, `setSubtitles`, `chooseSubtitle`, `rememberSubtitleChoice`, `subtitleSync`, `subtitleSearch`, `autoSubtitles` | Reads `ctx.active`, `ctx.app`, `ctx.session`, `ctx.preferenceViewer`, `ctx.searchLibrary`, `ctx.mediaUrl`, `ctx.withinMovieLoad`, `ctx.seriesView`, `ctx.noteLookupFailure` |
| `movie-playback-media.js` | `loadHls`, `videoRange`, `conversionReasons`, `negotiateStream`, `attachPlaybackHls`, `startNativeHls`, `buildPlaybackInfo`, `loadPlaybackMetadata`, `createFullscreenControl`, `chooseResume` | Reads `ctx.active`, `ctx.session`, `ctx.mediaBase`, `ctx.movieUi`, `ctx.currentConnection`, `ctx.qualityFor`, `ctx.getConnectionRevision`, `ctx.withinMovieLoad`, `ctx.request`, `ctx.searchLibrary`, `ctx.mediaUrl`, `ctx.seriesEpisodes`, `ctx.cardArtwork`, `ctx.note`, `ctx.noteLookupFailure`, `ctx.showPlaybackNotice`, `ctx.closePlayback` |
| `movie-playback.js` | `createMoviePlayback(ctx)` — `report`, `closePlayback`, `stop`, `readResume`, `play` | Attaches `ctx.play`, `ctx.playback`; reads `ctx.seriesView`, `ctx.toolbar`, `ctx.browse`, `ctx.scrollHost`, `ctx.reloadResume`, `ctx.publishNavigation`, `ctx.openSeries`, `ctx.cancelSlowSearch`, `ctx.cardArtwork` |
| `movie-detail-meta.js` | `createDetailMeta(ctx)` — `localTrailerFor`, `trailerFor`, `youtubeWatch`, `playAction`, `loadRatings`, `setTitleLogo`, `renderCast`, `loadRelated`, `attachDetailTrailer`, `attachRelatedShelf` | Attaches trailer/cast/related/action helpers to `ctx`; reads `ctx.browseShelves`, `ctx.trackedDownloads`, `ctx.openPerson`, `ctx.openSeries`, `ctx.play`, `ctx.card`, `ctx.shelfLane` |
| `movie-season-row.js` | `createSeasonRow(ctx)` — `seasonRow`, `updateSeasonState` | Attaches `ctx.seasonRow`, `ctx.updateSeasonState`; reads `ctx.nextDetailNumber`, `ctx.audioJobSlot`, `ctx.seasonDownload`, `ctx.queueEntry`, `ctx.startSearch`, `ctx.query` |
| `movie-seasons.js` | `attachSeriesSeasons(ctx, state)` — season pill bar, `ResizeObserver`, `choose`, `load`, `renderSeason`, `restoreEpisodeScroll`, `updateDownload` | Reads `ctx.seasonRow`, `ctx.updateSeasonState`, `ctx.seasonDownload`, `ctx.queueEntry`, `ctx.seriesCatalogue`, `ctx.downloadedLibraryTitle`, `ctx.localEpisodes`, `ctx.boundedCall`, `ctx.scrollHost`, `ctx.homeStatus` |
| `movie-person.js` | `createMoviePerson(ctx)` — `openPerson` | Attaches `ctx.openPerson`; reads `ctx.seriesView`, `ctx.catalogue`, `ctx.browse`, `ctx.results`, `ctx.toolbar`, `ctx.scrollHost`, `ctx.setDownloadPanel`, `ctx.publishNavigation`, `ctx.cardArtwork`, `ctx.card`, `ctx.shelfLane`, `ctx.requestTitleAction`, `ctx.openSeries`, `ctx.closeSeries` |
| `movie-detail.js` | `createMovieDetail(ctx)` — `publishNavigation`, `closeSeries`, `openSeries` | Owns `detailNumber`; attaches `ctx.seriesView`, `ctx.nextDetailNumber`, `ctx.publishNavigation`, `ctx.closeSeries`, `ctx.openSeries` |
| `movie-downloads-data.js` | `downloadPercent`, `downloadRemaining`, `releaseSeason`, `jobIncludesSeason`, `sameDownloadedTitle`, `releaseTail`, `downloadRing`, `createDownloadTracking(ctx)` | Attaches `ctx.downloadItems`, `ctx.trackedDownloads`, `ctx.saveDownloads`, `ctx.seriesCatalogue`, `ctx.queueEntry`, `ctx.seasonDownload`, `ctx.downloadedLibraryTitle`, `ctx.loadDownloadMetadata`, `ctx.openDownloadedTitle`, `ctx.updateCardDownload`, `ctx.attachCardDownload` |
| `movie-downloads.js` | `createDownloadsUi(ctx)` — `addAudio`, `downloadTray`, `downloadsPanel`, `setDownloadPanel`, `positionDownloadTray`, `audioJobSlot`, `updateAudioJobSlot`, `scheduleDownloads`, `refreshDownloadsAfterGrab`, `renderDownloadQueue`, `updateDownloads`, `mount()` | Attaches download tray, audio job, and polling helpers to `ctx` |
| `movie-cards.js` | `createMovieCards(ctx)` — `imageSource`, `cardArtwork`, `backdropSources`, `movieBackdrop`, `dismissContinue`, `continueMenu`, `card`, menu outside-click/resize listeners | Attaches `ctx.removeContinueLabel`, `ctx.imageSource`, `ctx.cardArtwork`, `ctx.backdropSources`, `ctx.movieBackdrop`, `ctx.dismissContinue`, `ctx.continueMenu`, `ctx.card` |
| `movie-shelves.js` | `createMovieShelves(ctx)` — `shelfLane`, `browseShelves`, `resetHomeShelves`, `pendingCards`, `placeBrowseCards`, `shelf` | Attaches `ctx.browseShelves`, `ctx.pendingCards`, `ctx.shelfLane`, `ctx.resetHomeShelves`, `ctx.placeBrowseCards`, `ctx.shelf` |
| `movie-search-external.js` | `createExternalSearch(ctx)` — `externalResults` | Attaches `ctx.externalResults` |
| `movie-search.js` | `createMovieSearch(ctx)` — search form, `browse`/`results`/`catalogue`, `requestTitleAction`, `startSearchProgress`, `stopSearchProgress`, `announceResults`, `replaceSearchResults`, `resetSearch`, `showSearch`, `findSeason`, `startSearch`, `clearSearch`, `mount()` | Attaches search DOM and helpers to `ctx` |
| `movie-hero.js` | `createMovieHero(ctx)` — `featured`, hero trailer preview, preload, rotation, `chooseHero`, `renderHero`, `updateHeroPager`, `syncHero`, `backgroundFor` | Attaches `ctx.featured`, `ctx.backgroundFor`, `ctx.resetHeroTrailer`, `ctx.scheduleHero`, `ctx.renderHero`, `ctx.syncHero`, `ctx.getHeroPick` |
| `movie-home.js` | `createMovieHome(ctx, homeBudget)` — home shelves (`resumeShelf`, `favoriteShelf`, `recentShelf`, `tvShelf`, `moviesShelf`, `collectionsShelf`, `genreShelves`), `favoriteAction`, `renderHome`, `loadGenres`, `refreshHome`, `applyHomeLayout`, `createCustomise` integration, TV/grid keyboard handler | Attaches `ctx.homeStatus`, `ctx.favoriteStatus`, `ctx.continueError`, `ctx.resumeShelf`, `ctx.favoriteShelf`, `ctx.recentShelf`, `ctx.tvShelf`, `ctx.moviesShelf`, `ctx.collectionsShelf`, `ctx.genreShelves`, `ctx.homeReady`, `ctx.homeLoad`, `ctx.renderHome`, `ctx.reloadResume`, `ctx.favoriteAction`, `ctx.isFavorite`, `ctx.markFavorite` |
| `movies.js` | Re-exports public utilities + `openMovies` composer (`stepBack`, browser Back `popstate` handling, `restoreNavigation`, `close`) | Calls module factories in dependency order |

## Initialization Order inside `openMovies`

1. `const ctx = createMovieSession(host, session, app, viewer);`
2. `const search = createMovieSearch(ctx);`
3. `createDownloadTracking(ctx);`
4. `createMovieCards(ctx);`
5. `createMovieShelves(ctx);`
6. `createDetailMeta(ctx);`
7. `createMoviePerson(ctx);`
8. `createMovieDetail(ctx);`
9. `const downloads = createDownloadsUi(ctx);`
10. `search.mount();`
11. `downloads.mount();`
12. `createMoviePlayback(ctx);`
13. `createExternalSearch(ctx);`
14. `createMovieHero(ctx);`
15. `createMovieHome(ctx, homeBudget);`
16. Arm browser history Back (`popstate`) and return `{ connectionChanged: ctx.connectionChanged, stepBack, restoreNavigation, close }`.

Note on DOM order inside `ctx.library`:
- `search.mount()` appends `toolbar` (when `.app-header .header-search` is absent) and `catalogue`.
- `downloads.mount()` appends `downloadTray` after `catalogue`.
- `createMovieHome` prepends `skeleton` to `catalogue` and appends `featured`, `favoriteStatus`, the 6 core shelves, `genreRetry`, `empty`, and `customiseBar` to `browse`.

## Verification Plan

1. Run `python -m unittest tests.test_file_sizes` after updating `tests/test_file_sizes.py` to remove the `movies.js` ceiling.
2. Audit all 20 `.js` files to verify every file is at most 500 lines, all 16 public exports of `movies.js` are intact, and every `import`/`export` and `ctx.*` reference resolves cleanly.
3. Note in the final handoff that `node --check` and headless `tests/movies*.cjs` could not be executed in this worker because shell access is restricted exclusively to `python -m unittest tests.test_file_sizes`.
