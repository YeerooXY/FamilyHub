import { text as t } from "./strings.js";
import { button, el, icon } from "./movie-dom.js";
import { moviePreviewLibrary, normalizeMovieUi, readMovieUi, saveMovieUi, timeoutSignal } from "./movie-preferences.js";
import { createBackdropPalette, searchTitle } from "./movie-helpers.js";

export function createMovieSession(host, session, app, viewer) {
    const preview = !session;
    const previewItems = preview ? moviePreviewLibrary().map((item, index) => ({
        ...item, UserData: {...item.UserData, LastPlayedDate: new Date(Date.now() - index * 86400000).toISOString()}
    })) : [];
    const previewNextUp = previewItems.filter(item => item.Type === "Series").slice(0, 2).map((item, index) => ({
        ...item, Id: item.Id + "-episode", Type: "Episode", SeriesId: item.Id, SeriesName: item.Name,
        Name: ["The Crossing", "First Light"][index], ParentIndexNumber: 1, IndexNumber: index + 2,
        UserData: {LastPlayedDate: new Date(1000).toISOString()}
    }));
    if (preview) session = {url: "https://layout-preview.invalid/", media_url: "https://layout-preview.invalid/", user: "preview"};
    const base = new URL(session.url.replace(/\/?$/, "/"));
    const mediaBase = new URL(session.media_url);
    if (!preview && (mediaBase.protocol !== "https:" || mediaBase.origin !== new URL(viewer.server).origin)) throw Error("Invalid movie media origin");
    const life = new AbortController();

    const ctx = {
        host, session, app, viewer, preview, base, mediaBase, life,
        active: true,
        uiChanged: () => {}
    };

    const url = (path, params = {}) => {
        const target = new URL(path.replace(/^\/+/, ""), base);
        if (target.origin !== base.origin) throw Error("Invalid movie URL");
        for (const [key, value] of Object.entries(params)) target.searchParams.set(key, value);
        return target;
    };
    const request = async (path, params, body, signal = life.signal) => {
        const activeSignal = signal ?? timeoutSignal(8000);
        if (activeSignal.aborted) throw new DOMException(t("Movie request cancelled"), "AbortError");
        if (preview) {
            if (body || !["Items", "UserItems/Resume", "Shows/NextUp", "Genres"].includes(path)) throw Error("Unavailable in layout preview");
            const group = previewItems.find(item => item.Id === params.parentId)?.ChildIds;
            const items = path === "Shows/NextUp" ? previewNextUp :
                path === "Genres" ? [...new Set(previewItems.flatMap(item => item.Genres))].map(Name => ({Name})) :
                previewItems.filter(item => (!params.includeItemTypes || params.includeItemTypes.split(",").includes(item.Type)) &&
                    (!group || group.includes(item.Id)) && (!params.genres || item.Genres.includes(params.genres)) &&
                    (!params.isFavorite || item.UserData.IsFavorite) &&
                    (!params.searchTerm || searchTitle(item.Name).includes(searchTitle(params.searchTerm))) &&
                    (path !== "UserItems/Resume" || item.UserData.PlayedPercentage > 0));
            if (params.sortBy === "DateCreated") items.sort((a, b) => b.DateCreated.localeCompare(a.DateCreated));
            const start = params.startIndex ?? 0;
            return {Items: items.slice(start, start + (params.limit ?? items.length)), TotalRecordCount: items.length};
        }
        const query = new URLSearchParams(params).toString();
        let abort;
        const cancelled = new Promise((_resolve, reject) => {
            abort = () => reject(new DOMException(t("Movie request cancelled"), "AbortError"));
            activeSignal.addEventListener("abort", abort, {once: true});
        });
        try {
            const json = await Promise.race([app.invokeMethodAsync("MovieLibrary", path, query, body ?? null), cancelled]);
            const reply = JSON.parse(json);
            if (!Object.prototype.hasOwnProperty.call(reply, "result")) throw Error("Jellyfin request failed");
            return reply.result;
        } finally {
            activeSignal.removeEventListener("abort", abort);
        }
    };
    const mediaUrl = (path, params) => {
        const original = url(path.startsWith(base.pathname) ? path.slice(base.pathname.length) : path, params);
        if (!original.pathname.startsWith(base.pathname)) throw Error("Invalid movie media path");
        for (const key of Array.from(original.searchParams.keys())) {
            if (/^(?:api[_-]?key|token|access[_-]?token|x-emby-token|x-mediabrowser-token)$/i.test(key)) original.searchParams.delete(key);
        }
        const target = new URL(original.pathname.slice(base.pathname.length), mediaBase);
        if (!target.href.startsWith(mediaBase.href)) throw Error("Invalid movie media path");
        target.search = original.search;
        return target;
    };
    async function withinMovieLoad(run, signal, budget = 9500) {
        const bounded = new AbortController();
        const cancel = () => bounded.abort();
        const timer = setTimeout(cancel, budget);
        if (signal.aborted) cancel();
        else signal.addEventListener("abort", cancel, {once: true});
        try { return await run(bounded.signal); }
        finally { clearTimeout(timer); signal.removeEventListener("abort", cancel); }
    }
    const searchLibrary = (path, params, body, signal) =>
        withinMovieLoad(bounded => request(path, params, body, bounded), signal);

    // Limit repeated reports while keeping the initial and forced attempts distinct.
    const lastNote = new Map();
    const send = (kind, method, title, minutes, diagnostics = null) =>
        Promise.resolve(app.invokeMethodAsync("MovieEvent", kind, method ?? "", title ?? "", minutes ?? null, diagnostics)).catch(() => {});
    const note = (kind, method = "", diagnostics = null) => {
        const key = kind + ":" + method + ":" + (diagnostics?.forced ?? diagnostics?.reason ?? "");
        if (!ctx.active || performance.now() - (lastNote.get(key) ?? -6e4) < 6e4) return;
        lastNote.set(key, performance.now());
        send(kind, method, "", null, diagnostics);
    };
    const noteLookupFailure = (kind, error, method) => note(kind, method, {
        reason: error?.name === "AbortError" ? "timeout" : error instanceof SyntaxError || error instanceof TypeError
            ? "invalid_response" : "request_failed"
    });

    const status = el("p");
    status.setAttribute("role", "status");
    status.className = "movie-load-status";
    const shelfStatus = el("p");
    shelfStatus.className = "movie-visually-hidden";
    shelfStatus.setAttribute("role", "status");
    const relatedFailures = [t("Related films are unavailable"), t("Related series are unavailable")];
    const player = el("section"), library = el("div");
    player.className = "movie-player";
    player.tabIndex = -1;
    player.setAttribute("aria-label", t("Movie player"));
    const preferenceViewer = viewer ?? [base.origin, session.user];

    // Customisation: this device's cached copy paints first, then the profile's saved copy on the server replaces it.
    let movieUi = readMovieUi(preferenceViewer), uiNotice = null;
    const customiseHooks = {refresh: undefined, noticeChanged: () => {}};
    let uiSaving = Promise.resolve(), queuedUiSaves = 0, uiConflict = null;
    const applyThemeUi = () => {
        host.dataset.movieOled = String(movieUi.oled);
        document.body.dataset.movieOled = String(movieUi.oled);
    };
    life.signal.addEventListener("abort", () => { delete document.body.dataset.movieOled; }, {once: true});
    applyThemeUi();
    function adoptUi(preferences) {
        const next = normalizeMovieUi({...preferences?.movie_ui, revision: preferences?.movie_ui_revision});
        const same = JSON.stringify({...next, revision: 0}) === JSON.stringify({...movieUi, revision: 0});
        if (same && next.revision === movieUi.revision) return false;
        movieUi = next;
        saveMovieUi(preferenceViewer, movieUi);
        applyThemeUi();
        // A new revision alone changes nothing on screen, so the sheet is not rebuilt under the user's hands.
        if (!same) ctx.uiChanged();
        return !same;
    }
    function setUiNotice(text, actions = []) {
        uiNotice = text ? {text, actions} : null;
        customiseHooks.noticeChanged();
    }
    // A failed layout save keeps the change on this device and reports why, so the server log shows the cause.
    function uiSaveFailed(reason, retry) {
        note("layout-sync-failed", "", {reason});
        setUiNotice(t("Could not save this to the server. It is kept on this device."), [[t("Try saving again"), retry]]);
    }
    async function readServerUi() {
        if (preview) return null;
        try {
            const reply = JSON.parse(await app.invokeMethodAsync("MovieProfilePreferences", null));
            if (reply?.preferences) return reply.preferences;
            if (reply?.error) note("layout-sync-failed", "", {reason: "request_failed"});
        } catch (error) { noteLookupFailure("layout-sync-failed", error); }
        return null;
    }
    // Only the changed keys are sent, so a setting changed on another device is kept. A list order carries the
    // revision the user saw: when it is stale the current layout is shown and the user confirms the change again.
    function saveUi(changes) {
        movieUi = normalizeMovieUi({...movieUi, ...changes});
        saveMovieUi(preferenceViewer, movieUi);
        applyThemeUi();
        ctx.uiChanged();
        if (preview) return Promise.resolve(true);
        queuedUiSaves++;
        return uiSaving = uiSaving.then(() => sendUi(changes)).finally(() => { queuedUiSaves--; });
    }
    async function sendUi(changes) {
        const lists = "rows" in changes || "titleSections" in changes;
        const retry = () => void saveUi(changes);
        try {
            const reply = JSON.parse(await app.invokeMethodAsync("MovieProfilePreferences",
                {movie_ui: changes, ...(lists ? {movie_ui_revision: movieUi.revision} : {})}));
            if (reply?.preferences) {
                uiConflict = null;
                // Later saves are still queued: keep their optimistic state and only take the new revision.
                if (queuedUiSaves === 1) adoptUi(reply.preferences);
                else if (Number.isSafeInteger(reply.preferences.movie_ui_revision)) {
                    movieUi = {...movieUi, revision: reply.preferences.movie_ui_revision};
                    saveMovieUi(preferenceViewer, movieUi);
                }
                setUiNotice("");
                return true;
            }
            if (reply?.status === 409) {
                const current = await readServerUi();
                if (current) adoptUi(current);
                note("layout-sync-failed", "", {reason: "conflict"});
                uiConflict = changes;
                setUiNotice(current ? t("Your layout changed on another device. The current layout is shown.")
                    : t("Your layout changed on another device. Reopen this sheet to load it."),
                current ? [[t("Apply my change again"), () => { uiConflict = null; void saveUi(changes); }],
                    [t("Keep the current layout"), () => { uiConflict = null; setUiNotice(""); }]] : []);
                return false;
            }
            throw Object.assign(Error("layout save failed"), {reason: "request_failed"});
        } catch (error) {
            uiSaveFailed(error?.reason ?? (error instanceof SyntaxError ? "invalid_response" : "request_failed"), retry);
            return false;
        }
    }

    const connection = navigator.connection;
    let connectionRevision = 0;
    async function currentConnection() {
        const native = await app.invokeMethodAsync("MovieConnectionKind").catch(() => null);
        if (native === "cellular" || native === "wifi") return {kind: native, saveData: native === "cellular"};
        const type = connection?.type;
        const kind = type === "cellular" ? "cellular" : type === "wifi" || type === "ethernet" ? "wifi" : "unknown";
        return {kind, saveData: kind === "cellular" || connection?.saveData};
    }
    const qualityFor = (choice, network) => choice === "auto" ? (network.saveData ? "saver" : "full") : choice;
    function connectionChanged() {
        connectionRevision++;
        ctx.resetHeroTrailer?.();
        ctx.scheduleHero?.();
        return ctx.playback?.refreshQuality();
    }
    connection?.addEventListener?.("change", connectionChanged, { signal: life.signal });
    host.replaceChildren(status, shelfStatus, player, library);

    const call = async (method, ...args) => {
        if (preview) throw Error(t("Unavailable in layout preview"));
        return JSON.parse(await app.invokeMethodAsync(method, ...args));
    };
    const boundedCall = (signal, method, ...args) => withinMovieLoad(async bounded => {
        if (bounded.aborted) throw bounded.reason;
        let cancel;
        const stopped = new Promise((_resolve, reject) => {
            cancel = () => reject(bounded.reason);
            bounded.addEventListener("abort", cancel, {once: true});
        });
        try { return await Promise.race([call(method, ...args), stopped]); }
        finally { bounded.removeEventListener("abort", cancel); }
    }, signal);

    const playbackNotice = el("div"), playbackMessage = el("p");
    let noticeTimer, noticeOpener;
    function clearPlaybackNotice() {
        if (playbackNotice.contains(document.activeElement))
            (noticeOpener?.isConnected && !noticeOpener.closest("[hidden]") ? noticeOpener : ctx.browse).focus({preventScroll: true});
        clearTimeout(noticeTimer);
        playbackNotice.hidden = true;
        playbackMessage.textContent = "";
        noticeOpener = undefined;
    }
    const dismissNotice = button("", clearPlaybackNotice);
    dismissNotice.setAttribute("aria-label", t("Dismiss playback notice"));
    dismissNotice.append(icon("m6 6 12 12M18 6 6 18"));
    playbackNotice.className = "movie-playback-notice";
    playbackNotice.hidden = true;
    playbackMessage.setAttribute("role", "status");
    playbackNotice.append(icon("M12 8v5m0 3h.01M22 12a10 10 0 1 1-20 0 10 10 0 0 1 20 0Z"), playbackMessage, dismissNotice);
    host.append(playbackNotice);
    function scheduleNoticeDismissal() {
        clearTimeout(noticeTimer);
        noticeTimer = setTimeout(() => {
            if (!playbackNotice.contains(document.activeElement)) clearPlaybackNotice();
        }, 8000);
    }
    playbackNotice.addEventListener("focusout", scheduleNoticeDismissal);
    life.signal.addEventListener("abort", () => clearTimeout(noticeTimer), {once: true});
    function showPlaybackNotice(message, opener) {
        status.textContent = "";
        noticeOpener = opener;
        playbackNotice.hidden = false;
        playbackMessage.textContent = message;
        scheduleNoticeDismissal();
    }

    // Episodes of a series for the Episodes sheet and the next episode.
    async function localEpisodes(id, signal, season) {
        const items = [];
        let startIndex = 0, page;
        do {
            page = await request(`Shows/${encodeURIComponent(id)}/Episodes`, {
                userId: session.user, enableUserData: true, isMissing: false, startIndex, limit: 100,
                fields: "MediaStreams,Overview,ProviderIds",
                ...(season == null ? {} : {season})
            }, undefined, signal);
            if (!Array.isArray(page?.Items)) throw new TypeError("Invalid episodes");
            items.push(...page.Items.filter(item => !item.IsMissing && item.LocationType !== "Virtual"));
            startIndex += page.Items.length;
        } while (page.Items.length && startIndex < page.TotalRecordCount);
        return items;
    }
    function seriesEpisodes(item) {
        return withinMovieLoad(signal => localEpisodes(item.SeriesId, signal), life.signal).then(items => items.sort((a, b) =>
            (a.ParentIndexNumber ?? 0) - (b.ParentIndexNumber ?? 0) || (a.IndexNumber ?? 0) - (b.IndexNumber ?? 0)));
    }

    Object.defineProperties(ctx, {
        movieUi: { get: () => movieUi, set: value => { movieUi = value; } },
        uiNotice: { get: () => uiNotice },
        uiConflict: { get: () => uiConflict }
    });
    return Object.assign(ctx, {
        url, request, mediaUrl, withinMovieLoad, searchLibrary, call, boundedCall,
        send, note, noteLookupFailure,
        status, shelfStatus, relatedFailures, player, library, preferenceViewer,
        customiseHooks, adoptUi, readServerUi, saveUi,
        currentConnection, qualityFor, connectionChanged, getConnectionRevision: () => connectionRevision,
        backdropPalette: createBackdropPalette(),
        clearPlaybackNotice, showPlaybackNotice,
        localEpisodes, seriesEpisodes,
        largeBackdrop: matchMedia("(min-width: 1921px)")
    });
}
