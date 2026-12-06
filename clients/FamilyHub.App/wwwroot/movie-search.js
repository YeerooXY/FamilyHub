import { serverError, text as t } from "./strings.js";
import { button, el, icon } from "./movie-dom.js";
import { plural, searchPath, searchTitle } from "./movie-helpers.js";

export function createMovieSearch(ctx) {
    const { host, session, life, library, preview, call, boundedCall, note, searchLibrary, withinMovieLoad, localEpisodes } = ctx;

    const form = el("form"), query = el("input"), submit = el("button");
    form.className = "movie-search";
    form.setAttribute("role", "search");
    form.setAttribute("aria-label", t("Movies and TV"));
    query.type = "search";
    query.placeholder = t("Movies, series, or episodes");
    query.setAttribute("aria-label", t("Search movies and TV"));
    query.maxLength = 120;
    query.enterKeyHint = "search";
    submit.setAttribute("aria-label", t("Search"));
    submit.type = "submit";
    submit.append(icon(searchPath));
    const browse = el("div"), results = el("div");
    browse.className = "movie-browse";
    results.className = "movie-search-results";
    const clear = button("", () => clearSearch());
    clear.setAttribute("aria-label", t("Clear"));
    clear.append(icon("M6 6l12 12M18 6 6 18"));
    clear.hidden = true;
    const scrollHost = host.closest(".workspace > main") ?? document.scrollingElement ?? document.documentElement;
    const searchAnnouncement = el("p"), searchProgress = el("p"), searchProgressText = el("span");
    searchProgress.className = "movie-search-progress";
    searchProgressText.setAttribute("role", "status");
    searchProgress.append(searchProgressText);
    searchAnnouncement.className = "movie-visually-hidden";
    searchAnnouncement.setAttribute("role", "status");
    searchAnnouncement.setAttribute("aria-atomic", "true");

    let searchRequest, searchTimer, submittedTerm, homeScrollTop;
    ctx.searchCount = 0;
    ctx.cancelSlowSearch = undefined;
    ctx.slowSearchNumber = 0;

    const requestStates = {
        pending: t("Waiting for approval"), approved: t("Request approved"), failed: t("Request needs attention"),
        available: t("Available in the library"), existing: t("Already requested or available"),
        no_seasons: t("No seasons available to request"), requested: t("Request received")
    };
    function requestTitleAction(item, season, message, row, alive = () => ctx.active) {
        const unavailable = item.status === 6 || (season == null && (item.status === 5 || item.kind === "movie" && [2, 3].includes(item.status)));
        if (unavailable) {
            message.textContent = {2: requestStates.pending, 3: t("Requested"), 5: requestStates.available, 6: t("Requests disabled for this title")}[item.status];
            return null;
        }
        const label = item.kind === "movie" ? t("Request download") : season == null ? t("Request all seasons") : t("Request season ") + season;
        const action = button(label, async () => {
            if (action.getAttribute("aria-disabled") === "true") return;
            if (document.activeElement === document.body) action.focus();
            action.setAttribute("aria-disabled", "true");
            message.textContent = t("Sending request…");
            let reply;
            try { reply = await call("MovieRequest", item.kind, item.id, season ?? null); }
            catch { reply = {error: t("Could not confirm the request. Try again.")}; }
            if (!alive() || !row.isConnected) return;
            if (reply?.error || !Object.prototype.hasOwnProperty.call(requestStates, reply?.state)) {
                action.removeAttribute("aria-disabled");
                message.textContent = serverError(reply, t("Could not confirm the request. Try again."));
                return;
            }
            message.textContent = requestStates[reply.state];
            if (document.activeElement === action) { message.tabIndex = -1; message.focus(); }
            action.remove();
        });
        action.className = "movie-source-action";
        action.setAttribute("aria-label", `${label}: ${item.title}${item.year ? ` (${item.year})` : ""}`);
        return action;
    }

    function startSearchProgress() {
        if (searchProgressText.textContent) return;
        searchProgress.classList.add("is-checking");
        searchProgressText.textContent = t("Searching…");
    }
    function stopSearchProgress() {
        searchProgress.classList.remove("is-checking");
        searchProgressText.textContent = "";
    }
    function announceResults(external = 0, showEmpty = false) {
        if (searchAnnouncement.textContent) return;
        const count = ctx.searchCount + external;
        searchAnnouncement.classList.toggle("movie-visually-hidden", !showEmpty || count > 0);
        searchAnnouncement.textContent = count ? t("{0} found.", plural(count, "title")) : t("No titles found.");
    }
    function replaceSearchResults() {
        clearTimeout(searchTimer);
        searchRequest?.abort();
        submittedTerm = undefined;
        if (results.contains(document.activeElement)) submit.focus({preventScroll: true});
        results.replaceChildren();
        searchAnnouncement.textContent = "";
        stopSearchProgress();
        ctx.searchCount = 0;
    }
    function resetSearch(fromHistory = false) {
        while (ctx.seriesView) ctx.closeSeries(query, fromHistory, fromHistory);
        replaceSearchResults();
        clear.hidden = true;
        browse.hidden = false;
        if (homeScrollTop !== undefined) {
            scrollHost.scrollTop = homeScrollTop;
            ctx.resetHomeShelves();
            homeScrollTop = undefined;
        }
    }
    function showSearch() {
        homeScrollTop ??= scrollHost.scrollTop;
        clear.hidden = false;
        browse.hidden = true;
        if (header) scrollHost.scrollTop = 0;
    }
    async function findSeason(title, season, signal) {
        const shows = await searchLibrary("Items", {userId: session.user, recursive: true, includeItemTypes: "Series",
            searchTerm: title, limit: 12}, undefined, signal);
        const matches = shows.Items.filter(item => item.Name.localeCompare(title, undefined, {sensitivity: "base"}) === 0);
        const pages = await withinMovieLoad(bounded => Promise.all(matches.slice(0, 3).map(item => localEpisodes(item.Id, bounded, season))), signal);
        const items = pages.flatMap((page, index) => page.filter(item => item.ParentIndexNumber === season)
            .map(item => ({...item, SeriesId: matches[index].Id, SeriesName: matches[index].Name})));
        return {Items: items, TotalRecordCount: items.length};
    }
    function startSearch(findRelease = false, keepInput = false, identity = null) {
        const term = query.value.trim();
        if (!findRelease && term && term === submittedTerm) {
            if (!keepInput) submit.focus({preventScroll: true});
            return;
        }
        while (ctx.seriesView) ctx.closeSeries(submit);
        replaceSearchResults();
        if (!term) { resetSearch(); return; }
        if (!keepInput) submit.focus({preventScroll: true});
        showSearch();
        searchRequest = new AbortController();
        const signal = searchRequest.signal;
        if (findRelease) {
            ctx.externalResults(term, signal, {identity});
            return;
        }
        submittedTerm = term;
        startSearchProgress();
        const season = preview ? null : /^(.+?)\s+(?:season\s+|s)(\d{1,3})$/i.exec(term);
        const matching = !preview && term.length >= 2
            ? boundedCall(signal, "MovieMatches", term).catch(() => ({error: true}))
            : Promise.resolve({matches: []});
        let titleCount;
        const librarySettled = () => {
            void matching.then(reply => {
                if (!ctx.active || signal.aborted) return;
                stopSearchProgress();
                if (!preview && (!session.release_search_enabled || term.length < 2 || shelf.items.some(item =>
                    season || [item.Name, item.SeriesName].some(name => name && searchTitle(name) === searchTitle(term))))) {
                    note(session.release_search_enabled ? "releases-skipped" : "releases-disabled");
                }
                if (reply?.error) {
                    if (searchAnnouncement.textContent) return;
                    searchAnnouncement.classList.remove("movie-visually-hidden");
                    searchAnnouncement.textContent = t("Could not search titles. Try again.");
                    const retry = button(t("Retry title search"), () => {
                        submittedTerm = undefined;
                        startSearch();
                    });
                    results.append(retry);
                    return;
                }
                const list = Array.isArray(reply?.matches) ? reply.matches : [];
                titleCount ??= ctx.showMatchingTitles(list, signal, season && Number(season[2]), shelf.items);
                if (!titleCount && !ctx.searchCount && shelf.failed) return;
                announceResults(titleCount, true);
                if (!preview && term.length >= 2 && !titleCount && !ctx.searchCount) {
                    const fallback = button(t("Search for releases"), () => startSearch(true));
                    results.append(fallback);
                }
            });
            return true;
        };
        const shelf = ctx.shelf(t("In your library"), "Movie,Series,Episode", false, results, term, signal, {
            // The shelf runs noMatch on empty pages and failures. Also use it after rendering library cards.
            noMatch: librarySettled, match: () => false, format: "search",
            params: {fields: "MediaStreams,ProviderIds"},
            page: season ? () => findSeason(season[1], Number(season[2]), signal) : undefined
        });
    }

    form.onsubmit = event => {
        event.preventDefault();
        startSearch();
    };
    query.oninput = event => {
        if (event.isComposing) return;
        if (!query.value.trim()) { resetSearch(); return; }
        replaceSearchResults();
        showSearch();
        searchTimer = setTimeout(() => startSearch(false, true), 350);
    };
    form.append(query, submit, clear);
    const toolbar = el("div");
    toolbar.className = "movie-toolbar";
    toolbar.append(form);
    const catalogue = el("div");
    catalogue.className = "movie-catalogue";
    catalogue.append(browse, searchProgress, searchAnnouncement, results);
    const header = document.querySelector(".app-header .header-search");
    const clearSearch = () => { query.value = ""; query.focus({preventScroll: true}); resetSearch(); };

    function mount() {
        (header ?? library).append(toolbar);
        library.append(catalogue);
        const headerBack = document.getElementById("header-back");
        headerBack?.addEventListener("click", event => {
            if (document.getElementById("app-switcher")?.open) return;
            if (preview && ctx.seriesView) {
                event.stopPropagation();
                ctx.closeSeries();
                return;
            }
            if (toolbar.hidden || !query.value.trim()) return;
            event.stopPropagation();
            clearSearch();
        }, {signal: life.signal});
        document.addEventListener("keydown", event => {
            if (toolbar.hidden || query.disabled || event.defaultPrevented || event.altKey || event.ctrlKey || event.metaKey || document.querySelector("dialog[open]")) return;
            if (event.key === "Escape" && query.value) {
                event.preventDefault();
                clearSearch();
            } else if (event.key === "/" && !event.target.closest?.("input, textarea, select, [contenteditable=true]")) {
                event.preventDefault();
                query.focus({preventScroll: true});
            }
        }, {signal: life.signal});
        life.signal.addEventListener("abort", () => {
            clearTimeout(searchTimer);
            searchRequest?.abort();
            ctx.abortDownloadPanel?.();
            for (let view = ctx.seriesView; view; view = view.parent) view.controller.abort();
            toolbar.remove();
        }, {once: true});
    }

    Object.assign(ctx, {
        form, query, submit, clear, toolbar, browse, results, catalogue, scrollHost,
        searchAnnouncement, searchProgress, searchProgressText, icon,
        requestTitleAction, startSearchProgress, stopSearchProgress, announceResults,
        replaceSearchResults, resetSearch, showSearch, findSeason, startSearch, clearSearch
    });
    return { mount };
}
