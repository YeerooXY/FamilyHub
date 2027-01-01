import { text as t } from "./strings.js";
import { button, el } from "./movie-dom.js";
import { buildPlayerUi, watchPlayerIdle } from "./movie-player-ui.js";
import { movieAudioSync } from "./movie-audio-sync.js";
import { ratingBadge } from "./movie-releases.js";
import { preferencesKey, readMoviePreferences, timeoutSignal } from "./movie-preferences.js";
import { isShortMovie, seriesCardItem } from "./movie-helpers.js";
import { mediaErrorMessage, preparePlaybackTracks } from "./movie-playback-tracks.js";
import { attachPlaybackHls, buildPlaybackInfo, chooseResume as promptResumeChoice, createFullscreenControl,
    loadPlaybackMetadata, negotiateStream, startNativeHls } from "./movie-playback-media.js";

const connectionSettleMs = 10_000;

export function createMoviePlayback(ctx) {
    const { host, session, app, life, player, library, status, preview, preferenceViewer,
        request, withinMovieLoad, send, note, noteLookupFailure, clearPlaybackNotice, showPlaybackNotice } = ctx;
    let video, current, selection = 0, reports = Promise.resolve();
    const pendingReportsByItem = new Map();
    let autoHintShown = false;

    function report(action, playback, media) {
        const runtime = playback.source.RunTimeTicks || playback.item.RunTimeTicks || media.duration * 1e7;
        if (playback.item.Type === "Trailer" || isShortMovie(runtime)) return;
        const data = { ItemId: playback.item.Id, MediaSourceId: playback.source.Id,
            PlaySessionId: playback.id, PositionTicks: Math.round(media.currentTime * 1e7),
            IsPaused: media.paused, CanSeek: media.seekable.length > 0, PlayMethod: playback.method };
        const pending = reports.then(() => request("Sessions/Playing" + action, {fhUsage: playback.usageId}, data, null))
            .then(playback.updateUsage)
            .catch(() => { if (ctx.active) { status.textContent = t("Watch progress could not be saved."); note("progress-save-failed", playback.method); } })
            .finally(() => {
                if (pendingReportsByItem.get(data.ItemId) === pending) pendingReportsByItem.delete(data.ItemId);
            });
        pendingReportsByItem.set(data.ItemId, pending);
        reports = pending;
    }

    const { nativeFullscreen, appFullscreen, isFullscreen, setFullscreen, enterPlayer, leavePlayer } =
        createFullscreenControl({ host, app, player, signal: life.signal });

    const subtitleAttempts = new Set();
    let playerLife = null;
    let playerItem, playerOpener, playerScroll, playerEntryOpen = false, closingPlayback, resumeRequest;
    let guideStarted = false, streamId, playerInfo, shuffleQueue;
    const openingMessage = item => t("Opening ") + item.Name + "…";

    async function closePlayback(keepFocus = false, fromHistory = false) {
        if (!playerItem || closingPlayback) return;
        closingPlayback = true;
        try {
            resumeRequest?.abort();
            const opener = playerOpener;
            const scroll = playerScroll;
            const entered = playerEntryOpen;
            const closing = ++selection;
            await leavePlayer();
            if (!ctx.active || closing !== selection) return;
            ctx.watch?.closed();
            if (status.textContent === openingMessage(playerItem)) status.textContent = "";
            playerItem = playerOpener = playerScroll = streamId = playerInfo = shuffleQueue = undefined;
            playerEntryOpen = false;
            library.hidden = false;
            ctx.toolbar.hidden = !!ctx.seriesView;
            if (!keepFocus || player.contains(document.activeElement) || document.activeElement === document.body) {
                let replacement = opener;
                if (!opener?.isConnected || opener.closest("[hidden], [inert]")) {
                    const episodeId = opener?.dataset.episodeId;
                    const episode = episodeId ? [...(ctx.seriesView?.section.querySelectorAll("[data-episode-id]") ?? [])]
                        .find(node => node.dataset.episodeId === episodeId && !node.closest("[hidden], [inert]")) : null;
                    replacement = episode ?? ctx.seriesView?.section.querySelector(".movie-hero-play:not([hidden])") ??
                        ctx.seriesView?.section.querySelector("h2") ?? ctx.browse;
                }
                replacement.focus({preventScroll: true});
            }
            stop();
            if (scroll) {
                if (ctx.seriesView === scroll.detail && ctx.seriesView?.restoreEpisodeScroll)
                    ctx.seriesView.restoreEpisodeScroll(scroll.page, scroll.episodeTop);
                else ctx.scrollHost.scrollTop = scroll.page;
            }
            const closedSelection = selection;
            void reports.then(() => {
                if (ctx.active && closedSelection === selection) void ctx.reloadResume();
            });
            if (entered && !fromHistory) await ctx.publishNavigation("back");
        } finally {
            closingPlayback = false;
        }
    }

    function stop() {
        selection++;
        if (current?.started) {
            current.endBuffering?.();
            report("/Stopped", current, video);
            if (current.item.Type !== "Trailer") send("stopped", current.method, current.item.Name, Math.floor(video.currentTime / 60));
        }
        const playback = current;
        const hls = playback?.hls;
        current = null;
        hls?.destroy();
        if (video) { video.pause(); video.removeAttribute("src"); video.load(); video = null; }
        if (playback) void playback.sampleUsage();
        playerLife?.abort();
        playerLife = null;
        player.replaceChildren();
    }

    async function readResume(item, signal) {
        await pendingReportsByItem.get(item.Id);
        return withinMovieLoad(bounded => request("Items/" + item.Id, {userId: session.user}, undefined, bounded), signal)
            .then(fresh => fresh ?? item).catch(error => {
                if (!signal.aborted) noteLookupFailure("resume-position-unavailable", error);
                return item;
            });
    }

    const chooseResume = (item, opener, signal, position, total) =>
        promptResumeChoice({ ctx, player, host, item, opener, signal, position, total });

    async function play(item, opener, options = {}) {
        ctx.cancelSlowSearch?.();
        if (!ctx.active || preview || item.Demo || closingPlayback) return;
        resumeRequest?.abort();
        const { audioIndex, position, paused, burnedSubtitle } = options;
        const attempt = options.askResume && position == null ? new AbortController() : null;
        resumeRequest = attempt;
        const requestSignal = attempt?.signal ?? life.signal;
        const forceTranscode = options.forceTranscode || burnedSubtitle != null;
        let rev = selection, opened = false;
        const run = { ui: null, metadataLoaded: false, recovering: false, nativeRetried: false, initialSubtitle: -1,
            isStale: () => !ctx.active || rev !== selection };
        const prefs = readMoviePreferences(preferenceViewer);
        prefs.dataSaver = options.dataSaver ?? prefs.dataSaver;
        const opening = openingMessage(item);
        function openPlayer() {
            opened = true;
            clearPlaybackNotice();
            const previous = playerItem;
            if (options.shuffle || previous?.Id !== item.Id) shuffleQueue = options.shuffle;
            if (previous?.Id !== item.Id) playerInfo = undefined;
            else if (current) playerInfo = current.playbackInfoState?.();
            if (!previous || item.Type === "Movie" && previous.Id !== item.Id) guideStarted = false;
            if (previous?.Id !== item.Id || !streamId)
                streamId = Array.from(crypto.getRandomValues(new Uint8Array(16)), part => part.toString(16).padStart(2, "0")).join("");
            playerItem = item;
            playerOpener = opener;
            if (options.fromHistory) playerEntryOpen = true;
            else if (playerEntryOpen && previous?.Id !== item.Id) ctx.publishNavigation("replace");
            if (player.contains(document.activeElement)) player.focus({ preventScroll: true });
            stop();
            rev = selection;
            if (player.classList.contains("movie-expanded")) {
                status.textContent = "";
                const loading = el("p", opening);
                loading.className = "movie-ui-message movie-ui-line";
                loading.setAttribute("role", "status");
                player.append(loading);
                playerLife = new AbortController();
                watchPlayerIdle(player, playerLife.signal);
            } else status.textContent = opening;
        }
        if (!attempt) openPlayer();
        else if (!playerItem) status.textContent = opening;
        const media = el("video");
        // Chromium-based players (Android WebView, Windows WebView2, Chrome, Edge) answer "maybe" for HLS, but their
        // built-in HLS player rejects our transcodes (media error 4 on every transcoded film: owner phone and Windows,
        // 26 Nov). Wherever Media Source exists on a Chromium engine, hls.js does the work. iPhones from iOS 17.1 on have
        // Managed Media Source and use hls.js too: in the app Apple's own player gave error 4 for every film without asking
        // for any video (25 Dec). Older ones keep native HLS.
        const chromiumEngine = /\b(?:Chrome|Chromium|Edg|EdgA|OPR)\//.test(navigator.userAgent);
        const nativeHls = !!media.canPlayType("application/vnd.apple.mpegurl") &&
            !(globalThis.MediaSource && chromiumEngine) && !globalThis.ManagedMediaSource;
        let failure = t("The server did not return playback information.");
        let method = forceTranscode ? "Transcode" : "", selectedAudio, httpStatus, hlsError;
        const diagnostics = () => ({
            mediaCode: media.error?.code ?? null, mediaMessage: mediaErrorMessage(media.error?.message),
            hlsType: hlsError?.type ?? "", hlsDetails: hlsError?.details ?? "", hlsFatal: hlsError?.fatal ?? null,
            audioIndex: selectedAudio ?? audioIndex ?? null, hlsLoaded: !!globalThis.Hls,
            httpStatus: httpStatus ?? null, forced: !!forceTranscode
        });
        const captureStatus = (context, code) => {
            if ((context?.type === "manifest" || context?.type === "level" || context?.type === "audioTrack" || context?.frag)
                && code >= 100 && code <= 599) httpStatus = code;
        };
        try {
            const negotiated = await negotiateStream({ctx, item, opener, options, prefs, requestSignal, nativeHls,
                forceTranscode, burnedSubtitle, attempt, readResume, chooseResume, openPlayer,
                isStale: run.isStale,
                clearResumeRequest: () => { if (resumeRequest === attempt) resumeRequest = undefined; },
                onFailureMessage: text => { failure = text; }});
            if (!negotiated) return;
            if (negotiated.retryOptions) return play(item, opener, negotiated.retryOptions);
            let { stream, result, source, direct, nativePlaylist, hls, Hls, inputVideo, inputRange,
                limit, maxHeight, network, playbackConnection, quality, audio, original, originalLanguage,
                preferredAudio, audioLanguage, selectedTrack, reasons, toneMap, resume } = negotiated;
            item = negotiated.item;
            method = negotiated.method;
            selectedAudio = negotiated.selectedAudio;
            const usageId = streamId;
            stream.searchParams.set("fhUsage", usageId);
            let receivedBytes = null, usagePending;
            const playback = { item, source, id: result.PlaySessionId, dataSaver: prefs.dataSaver, method, usageId,
                updateUsage(snapshot) {
                    const bytes = snapshot?.bytes;
                    if (!Number.isSafeInteger(bytes) || bytes < 0 || (receivedBytes != null && bytes <= receivedBytes)) return;
                    receivedBytes = bytes;
                    run.ui?.updatePlaybackInfo();
                },
                sampleUsage() {
                    return usagePending ??= request("MediaUsage", {}, {stream: usageId}, timeoutSignal(1500))
                        .then(snapshot => {
                            if (!Number.isSafeInteger(snapshot?.bytes)) throw new TypeError(t("Missing byte count"));
                            playback.updateUsage(snapshot);
                        })
                        .catch(error => noteLookupFailure("media-usage-unavailable", error, method))
                        .finally(() => { usagePending = undefined; });
                }
            };
            const usageReady = playback.sampleUsage();
            const back = button(t("Back to movies"), stepBackRef);
            playerLife?.abort();
            playerLife = new AbortController();
            const playerSignal = playerLife.signal;
            const tracks = await preparePlaybackTracks({ctx, item, opener, options, prefs, source, media, audio,
                selectedAudio, original, originalLanguage, preferredAudio, audioLanguage, burnedSubtitle, resume,
                usageId, playback, playerSignal, run, subtitleAttempts, play});
            if (!tracks) return;
            if (tracks.burnSubtitle != null)
                return play(item, opener, {...options, audioIndex: selectedAudio, sourceId: source.Id, position: resume,
                    burnedSubtitle: tracks.burnSubtitle});
            const { audioPick, subtitlePick, notice, selectedAudioTrack, subtitleSync, subtitleSearch, autoSubtitles } = tracks;
            const watchGuide = prefs.parentalGuide && !guideStarted && ["Movie", "Episode"].includes(item.Type);
            const guideRating = item.OfficialRating || (item.Type === "Episode" && ctx.seriesView?.item.Id === item.SeriesId
                ? ctx.seriesView.item.OfficialRating : undefined);
            let guideLookup;
            current = playback; video = media;
            media.onloadedmetadata = () => {
                if (current !== playback) return;
                playback.setSubtitles(playback.subtitleOverride);
                if (!run.metadataLoaded && resume > 0 && resume < media.duration) media.currentTime = resume;
                run.metadataLoaded = true;
            };
            // Each stop of a second or longer goes to the server log once the film runs again.
            let bufferingSince = null;
            playback.endBuffering = () => {
                const seconds = bufferingSince == null ? 0 : Math.round((performance.now() - bufferingSince) / 1000);
                bufferingSince = null;
                if (seconds >= 1) send("buffered", playback.method, "", Math.floor(media.currentTime / 60), {seconds});
            };
            media.addEventListener("waiting", () => {
                if (current === playback && playback.started && !media.paused && !media.seeking) bufferingSince ??= performance.now();
            }, {signal: playerSignal});
            media.addEventListener("seeking", () => { bufferingSince = null; }, {signal: playerSignal});
            for (const type of ["playing", "pause"])
                media.addEventListener(type, playback.endBuffering, {signal: playerSignal});
            let last = performance.now();
            const progress = () => {
                if (current !== playback || !playback.started || media.ended) return;
                last = performance.now();
                report("/Progress", playback, media);
            };
            media.onplaying = () => {
                if (current !== playback) return;
                if (!playback.started) {
                    playback.started = true;
                    last = performance.now();
                    report("", playback, media);
                    if (item.Type !== "Trailer") send("started", playback.method, item.Name, Math.floor(media.currentTime / 60));
                    app.invokeMethodAsync("MovieStarted").catch(() => {});
                    if (guideLookup) void guideLookup.then(guide => {
                        if (current !== playback || guideStarted || media.ended) return;
                        guideStarted = true;
                        run.ui.startGuide(ratingBadge(guideRating || guide?.Rating), guide?.Categories);
                    });
                }
                status.textContent = "";
            };
            media.ontimeupdate = () => {
                if (!media.paused && !media.seeking && performance.now() - last >= 15000) progress();
            };
            media.onpause = progress;
            media.onseeked = progress;
            media.onended = () => {
                if (current !== playback || !playback.started) return;
                report("/Stopped", playback, media);
                playback.started = false;
            };
            const failed = (type = hlsError?.type) => {
                if (current !== playback || run.recovering) return;
                note("playback-error", playback.method, diagnostics());
                const retry = {audioIndex: selectedAudio, subtitleIndex: playback.subtitleOverride, burnedSubtitle, dataSaver: playback.dataSaver,
                    position: run.metadataLoaded ? media.currentTime : resume, paused: playback.started && media.paused,
                    sourceId: source.Id, forceTranscode: true};
                const code = media.error?.code;
                const playlistUnavailable = type === "playlist";
                const nativeSourceError = nativePlaylist && !playback.started && (code === 4 || type === "mediaError");
                if (!playlistUnavailable && nativeSourceError && !run.nativeRetried) {
                    run.nativeRetried = true;
                    void runStartNative();
                    return;
                }
                if (!playlistUnavailable && !nativeSourceError && !forceTranscode &&
                    (direct || playback.method === "DirectStream" || code === 3 || code === 4 || type === "mediaError")) {
                    run.recovering = true;
                    void play(item, opener, retry);
                    return;
                }
                // A converted stream that the player rejects often plays on the next start; retry twice before showing an error.
                const quiet = options.quietRetries ?? 0;
                if (forceTranscode && quiet < 2 && !playlistUnavailable && !playback.started &&
                    (code === 3 || code === 4 || type === "mediaError")) {
                    run.recovering = true;
                    setTimeout(() => { if (ctx.active && current === playback) void play(item, opener, {...retry, quietRetries: quiet + 1}); }, 800);
                    return;
                }
                const reason = playlistUnavailable ? t("The server stream could not start.") :
                    code === 2 || type === "networkError" ? t("The video stream stopped responding.") :
                    code === 3 || code === 4 || type === "mediaError" ? t("The video stream could not be decoded.") :
                    t("The server stream could not start.");
                run.ui?.showFailure(reason, () => play(item, opener, retry));
            };
            media.onerror = () => failed(null);
            if (!direct && !nativeHls && hls) {
                playback.hls = attachPlaybackHls(Hls, resume, captureStatus, data => {
                    const type = Object.values(Hls.ErrorTypes ?? {}).includes(data.type) ? data.type : "";
                    const details = Object.values(Hls.ErrorDetails ?? {}).includes(data.details) ? data.details : "";
                    hlsError = {type, details, fatal: !!data.fatal};
                    const statusCode = data.response?.code ?? data.networkDetails?.status;
                    if (statusCode >= 100 && statusCode <= 599) httpStatus = statusCode;
                    if (data.fatal) failed(data.type);
                });
            }
            const numbered = item.ParentIndexNumber != null && item.IndexNumber != null;
            for (const type of ["suspend", "ended"])
                media.addEventListener(type, playback.sampleUsage, {signal: playerSignal});
            const audioSync = audio.some(track => track.Index === selectedAudio && track.IsExternal) ?
                movieAudioSync(media, {signal: playerSignal, stream: stream.href,
                    Hls: playback.hls ? Hls : null, report: message => run.ui?.say(message),
                    useAudioElement: element => run.ui?.useAudioElement(element),
                    key: preferencesKey(preferenceViewer) + ":sync:" + item.Id}) : null;
            let qualityChange = 0;
            playback.refreshQuality = async () => {
                const change = ++qualityChange;
                const stale = () => current !== playback || change !== qualityChange;
                const nextConnection = await ctx.currentConnection();
                if (stale()) return;
                playbackConnection = nextConnection;
                run.ui.updatePlaybackInfo();
                await usagePending;
                if (stale()) return;
                void playback.sampleUsage();
                if (ctx.qualityFor(playback.dataSaver, nextConnection) === quality) return;
                // Phones leave Wi-Fi for a few seconds and come back. The film plays on from what is loaded, and starts
                // again in the other quality only when the new connection lasts. Without a connection it never does.
                await new Promise(resolve => setTimeout(resolve, connectionSettleMs));
                if (stale()) return;
                const settled = await ctx.currentConnection();
                if (stale() || settled.kind === "unknown") return;
                if (ctx.qualityFor(playback.dataSaver, settled) !== quality) {
                    send("reloaded", playback.method, "", Math.floor(media.currentTime / 60), {reason: "network"});
                    return play(item, opener, {
                        dataSaver: "auto", sheet: run.ui.openSheetName(), audioIndex, subtitleIndex: playback.subtitleOverride, burnedSubtitle,
                        position: run.metadataLoaded ? media.currentTime : resume, paused: media.paused,
                        forceTranscode: options.forceTranscode, sourceId: forceTranscode ? source.Id : undefined
                    });
                }
            };
            const ui = run.ui = buildPlayerUi({ media, surface: player, back, signal: playerSignal, subtitleSearch, subtitleSync, itemId: item.Id,
                fullscreenEnabled: nativeFullscreen || document.fullscreenEnabled || document.webkitFullscreenEnabled, isFullscreen, setFullscreen, appFullscreen,
                title: numbered ? `S${item.ParentIndexNumber}:E${item.IndexNumber} “${item.Name}”` : item.Name,
                kicker: item.SeriesName, description: item.Overview, audioPick, subtitlePick, audioSync, notice, burnedSubtitle, originalLanguage,
                autoSkipIntro: prefs.autoSkipIntro, autoSkipRecap: prefs.autoSkipRecap, autoNext: prefs.autoNext !== false,
                together: () => ctx.watch?.together(),
                chapterMarks: prefs.chapterMarks !== false,
                chapterFailed: reason => note("chapters-unavailable", method, {reason}),
                previewFailed: reason => note("seek-preview-unavailable", method, {reason}),
                segmentSeekFailed: () => note("segment-seek-failed", method),
                sampleUsage: playback.sampleUsage,
                playbackInfo: buildPlaybackInfo({media, stream, inputVideo, inputRange, selectedAudioTrack, method, toneMap,
                    limit, forceTranscode, burnedSubtitle, reasons, maxHeight, selectedTrack,
                    getBytes: () => receivedBytes, getConnection: () => playbackConnection}),
                styleKey: preferencesKey(preferenceViewer) + ":subtitle-style",
                findAudio: (opener, language) => ctx.addAudio(item, opener, player, playerSignal, language) });
            playback.showJobToast = ui.hint;
            playback.playbackInfoState = ui.playbackInfoState;
            player.replaceChildren(media, ui.root);
            if (["Movie", "Episode"].includes(item.Type))
                ctx.watch?.attach({media, ui, item, opener, signal: playerSignal, start: resume, hls: !!playback.hls});
            if (!playerScroll) {
                if (!options.fromHistory && !ctx.seriesView?.section.contains(opener) && ["Movie", "Episode"].includes(item.Type))
                    ctx.openSeries(seriesCardItem(item), opener, item.ParentIndexNumber);
                playerScroll = {detail: ctx.seriesView, page: ctx.scrollHost.scrollTop, episodeTop: ctx.seriesView?.episodesColumn?.scrollTop ?? 0};
                if (!playerEntryOpen) {
                    playerEntryOpen = true;
                    ctx.publishNavigation("open");
                }
            }
            enterPlayer();
            playback.setSubtitles(options.subtitleIndex);
            ui.syncSubtitles();
            autoSubtitles();
            if (["Movie", "Episode"].includes(item.Type)) {
                guideLookup = loadPlaybackMetadata({ctx, item, source, prefs, method, playback, playerSignal, ui, opener,
                    watchGuide, shuffleQueue, isCurrent: () => current === playback, play});
            }
            if (item.Type === "Trailer") media.addEventListener("ended", () => void closePlayback(), {signal: playerSignal});
            (ui.root.querySelector(".movie-watch-end:not([hidden]) button") ?? ui.playButton).focus({preventScroll: true});
            ui.reopenSheet(options.sheet, options.focusSubtitle);
            if (playerInfo) ui.reopenPlaybackInfo(playerInfo);
            library.hidden = true;
            ctx.toolbar.hidden = true;
            if (quality === "saver" && prefs.dataSaver === "auto" && !autoHintShown) {
                autoHintShown = true;
                const key = preferencesKey(preferenceViewer) + ":data-saver-hint";
                let seen = false;
                try { seen = !!localStorage.getItem(key); localStorage.setItem(key, "1"); } catch {}
                if (!seen) ui.hint(t("Switched to Saver on mobile data."));
            }
            status.textContent = "";
            const startMedia = () => {
                if (paused || ctx.watch?.starts() || current !== playback || run.recovering) return;
                const retried = run.nativeRetried;
                media.play().catch(error => {
                    if (current !== playback || run.recovering || retried !== run.nativeRetried) return;
                    if (error?.name === "NotSupportedError") failed("mediaError");
                    else if (!media.error) ui.say(t("Press play to start."));
                });
            };
            const runStartNative = () => startNativeHls({ctx, media, stream, playback, playerSignal, requestSignal, run, startMedia, failed});
            // Register before loading the media so the first range or HLS segment is counted.
            await usageReady;
            if (current !== playback) return;
            if (playback.hls) {
                playback.hls.once(Hls.Events.MANIFEST_PARSED, startMedia);
                playback.hls.loadSource(stream.href);
                playback.hls.attachMedia(media);
            } else if (nativePlaylist) {
                await runStartNative();
            } else {
                media.src = stream;
                startMedia();
            }
            if (network !== ctx.getConnectionRevision()) void playback.refreshQuality();
        } catch {
            if (ctx.active && rev === selection && !requestSignal.aborted) {
                if (!opened) {
                    note("open-failed", method, diagnostics());
                    if (current) current.showJobToast?.(failure + " Try again.");
                    else showPlaybackNotice(failure + " Try again.", opener);
                    return;
                }
                note("open-failed", method, diagnostics());
                await closePlayback();
                if (ctx.active && !playerItem) showPlaybackNotice(failure, document.activeElement);
            }
        } finally {
            attempt?.abort();
            if (attempt && resumeRequest === attempt) {
                resumeRequest = undefined;
                if (!opened && status.textContent === opening) status.textContent = "";
            }
        }
    }

    function stepBackRef() { return ctx.stepBack(); }

    ctx.play = play;
    ctx.playback = {
        play, stop, closePlayback, leavePlayer,
        isPlaying: () => Boolean(playerItem),
        isClosing: () => Boolean(closingPlayback),
        getPlayerItem: () => playerItem,
        getPlayerEntryOpen: () => playerEntryOpen,
        getCurrent: () => current,
        abortResume: () => resumeRequest?.abort(),
        hasResumeRequest: () => Boolean(resumeRequest),
        refreshQuality: () => current?.refreshQuality(),
        getReports: () => reports
    };
}
