import { text as t } from "./strings.js";
import { button, el, icon } from "./movie-dom.js";
import { createServiceStatus } from "./service-status.js";
import { createCustomise } from "./movie-customise.js";
import { homeRowNames, movieLoading, timeoutSignal, titleSectionNames, uiKey } from "./movie-preferences.js";
import { heartPath, isShortMovie, progressOf, searchTitle, titleKey } from "./movie-helpers.js";
import { createMovieCollections } from "./movie-collections.js";

export function createMovieHome(ctx, homeBudget) {
    const { host, session, life, library, browse, catalogue, query, submit, preview, preferenceViewer,
        request, withinMovieLoad, largeBackdrop } = ctx;

    const skeleton = movieLoading("home", 3, ctx.movieUi);
    const empty = el("section"), homeStatus = el("p"), entryFocus = document.activeElement;
    homeStatus.className = "movie-visually-hidden";
    homeStatus.setAttribute("role", "status");
    host.prepend(homeStatus);
    browse.setAttribute("role", "region");
    browse.setAttribute("aria-label", t("Movie library"));
    browse.tabIndex = -1;
    empty.className = "movie-library-empty";
    empty.append(el("h3", t("Your library is empty")), button(t("Search for a title"), () => query.focus()));
    empty.hidden = true;
    const favoriteStatus = el("p");
    favoriteStatus.className = "movie-favorite-status";
    favoriteStatus.setAttribute("role", "status");
    if (preview) {
        const previewLabel = el("p", t("Demo library"));
        previewLabel.className = "movie-preview-label";
        browse.append(previewLabel);
    }
    browse.append(ctx.featured, favoriteStatus);
    const fields = "Overview,Genres,ProviderIds,DateCreated,MediaStreams";
    const titleTypes = "Movie,Series";
    const resumeShelf = ctx.shelf(t("Continue watching"), "Movie,Episode", true, browse, "", life.signal,
        {singlePage: true, params: {fields}, accept: item =>
            !item.IsMissing && item.LocationType !== "Virtual" && !item.UserData?.Played &&
            (item.UserData?.PlaybackPositionTicks > 0 || item.UserData?.PlayedPercentage > 0)});
    const continueError = el("p");
    continueError.className = "movie-favorite-status";
    continueError.setAttribute("role", "status");
    resumeShelf.heading.after(continueError);
    resumeShelf.heading.addEventListener("blur", () => {
        if (!resumeShelf.items.length && !resumeShelf.failed) resumeShelf.section.hidden = true;
    });
    const favoriteShelf = ctx.shelf(t("My list"), titleTypes, false, browse, "", life.signal,
        {format: "favorites", params: {fields, isFavorite: true}, accept: item => item.UserData?.IsFavorite === true});
    const recentShelf = ctx.shelf(t("Recently added"), titleTypes, false, browse, "", life.signal,
        {format: "recent", params: {fields, sortBy: "DateCreated", sortOrder: "Descending", limit: 12}, singlePage: true,
            accept: item => Number.isFinite(Date.parse(item.DateCreated))});
    const tvShelf = ctx.shelf(t("Series"), "Series", false, browse, "", life.signal, {params: {fields}});
    const moviesShelf = ctx.shelf(t("Movies"), "Movie", false, browse, "", life.signal, {params: {fields}});
    const collectionsShelf = ctx.shelf(t("Collections"), "BoxSet", false, browse, "", life.signal,
        {format: "collections", params: {fields}});
    const genreOutage = createServiceStatus({
        detail: t("Reconnect to load movie genres."), label: t("Retry genres"), retry: refreshGenres,
        focus: () => browse, automatic: true
    });
    const genreRetry = genreOutage.card;
    browse.append(genreRetry, empty);
    catalogue.prepend(skeleton);
    browse.hidden = true;
    query.disabled = submit.disabled = true;
    ctx.genreShelves = [];
    ctx.homeReady = false;
    let genresLoaded = false, loadingHome = false, savingFavorite = false;
    requestAnimationFrame(() => { if (!ctx.homeReady && ctx.active) homeStatus.textContent = t("Loading movies and TV…"); });

    const movieCollections = createMovieCollections(ctx);
    browse.append(movieCollections.container);

    function isFavorite(title) {
        return favoriteShelf.items.some(item => item.Id === title.Id) || title.UserData?.IsFavorite === true;
    }
    function markFavorite(button, saved) {
        button.setAttribute("aria-pressed", String(saved));
    }
    function favoriteAction(title, message, original = title) {
        const id = title.Id;
        const favorite = button("", async () => {
            if (savingFavorite) return;
            savingFavorite = true;
            favorite.setAttribute("aria-disabled", "true");
            message.textContent = "";
            const next = favorite.getAttribute("aria-pressed") !== "true";
            try {
                await request(`UserFavoriteItems/${encodeURIComponent(id)}`, {}, {favorite: next}, timeoutSignal(8000));
                if (!ctx.active) return;
                title.UserData = {...title.UserData, IsFavorite: next};
                if (original !== title) original.UserData = {...original.UserData, IsFavorite: next};
                for (const shelf of ctx.browseShelves) {
                    for (const item of shelf.items) {
                        if (item.Id === id) item.UserData = {...item.UserData, IsFavorite: next};
                    }
                }
                const key = titleKey(title);
                favoriteShelf.cards.delete(key);
                favoriteShelf.items = favoriteShelf.items.filter(item => item.Id !== id);
                if (next) {
                    const node = ctx.card(title, "favorites");
                    node.dataset.titleKey = key;
                    favoriteShelf.items.unshift(title);
                    favoriteShelf.cards.set(key, node);
                }
                favoriteShelf.loaded = true;
                for (const node of library.querySelectorAll(".movie-hero-favorite")) {
                    if (node.dataset.favoriteId === id) markFavorite(node, next);
                }
                renderHome();
            } catch {
                if (ctx.active) message.textContent = t("Could not update My list. Try again.");
            } finally {
                savingFavorite = false;
                favorite.removeAttribute("aria-disabled");
            }
        });
        favorite.className = "movie-hero-favorite";
        favorite.dataset.favoriteId = id;
        favorite.setAttribute("aria-label", t("My list: ") + title.Name);
        markFavorite(favorite, isFavorite(title));
        favorite.append(icon(heartPath));
        return favorite;
    }

    function renderHome() {
        ctx.placeBrowseCards();
        for (let view = ctx.seriesView; view; view = view.parent) view.syncContinue?.();
        const resume = resumeShelf.items.find(item => progressOf(item) > 0);
        const candidates = new Map();
        if (resume) candidates.set(titleKey(resume), resume);
        const sources = [recentShelf.items, favoriteShelf.items, ctx.genreShelves.flatMap(shelf => shelf.items)];
        const unlistedBackdrop = item => !candidates.has(titleKey(item)) && ctx.hasBackdrop(item);
        for (const items of sources) {
            const item = items.find(unlistedBackdrop);
            if (item) candidates.set(titleKey(item), item);
        }
        for (const item of sources.flat()) {
            if (candidates.size === 5) break;
            if (unlistedBackdrop(item)) candidates.set(titleKey(item), item);
        }
        const first = candidates.values().next().value ?? recentShelf.items[0] ?? moviesShelf.items[0] ?? tvShelf.items[0] ?? favoriteShelf.items[0];
        const heroPick = ctx.getHeroPick();
        const pick = (heroPick && candidates.get(titleKey(heroPick))) ?? first;
        empty.hidden = !!pick || !!ctx.pendingCards.size || !!ctx.browseShelves.some(shelf => shelf.cards.size || shelf.failed) || !genreRetry.hidden;
        ctx.syncHero(pick, candidates, first);
    }

    // "Because you watched": up to three titles from watching history, picked at random on each visit, each with
    // TMDB recommendations the library does not hold. Failures stay silent: the shelves are an extra.
    let becauseLoaded = false;
    async function loadBecauseShelves() {
        if (becauseLoaded || preview || !ctx.active) return;
        becauseLoaded = true;
        const watched = [...new Map([...resumeShelf.items, ...moviesShelf.items, ...tvShelf.items]
            .filter(item => !isShortMovie(item.RunTimeTicks) && (item.UserData?.PlayCount > 0 || item.UserData?.Played || progressOf(item) > 0)
                && /^[1-9]\d{0,9}$/.test(String(item.ProviderIds?.Tmdb ?? item.ProviderIds?.TMDb ?? "")))
            .map(item => [titleKey(item), item])).values()];
        for (let i = watched.length - 1; i > 0; i--) {
            const j = Math.floor(Math.random() * (i + 1));
            [watched[i], watched[j]] = [watched[j], watched[i]];
        }
        for (const item of watched.slice(0, 3)) {
            if (!ctx.active || life.signal.aborted) return;
            const section = el("section");
            section.className = "movie-shelf movie-because";
            section.hidden = true;
            try {
                const found = await ctx.loadRelated(item, section, t("Because you watched {0}", item.Name), life.signal, life.signal);
                if (!found) continue;
                (genreRetry.isConnected ? genreRetry : browse).before(section);
            } catch {}
        }
    }
    async function loadGenres(bounded, quiet) {
        try {
            if (!genresLoaded) {
                const page = await request("Genres", {userId: session.user, includeItemTypes: titleTypes, sortBy: "SortName"}, undefined, bounded);
                if (!Array.isArray(page?.Items)) throw Error("Invalid genres");
                const watched = new Map();
                const watchedTitles = new Map([...moviesShelf.items, ...tvShelf.items, ...resumeShelf.items].map(item => [titleKey(item), item]));
                for (const item of watchedTitles.values()) {
                    const plays = isShortMovie(item.RunTimeTicks) ? 0 :
                        item.UserData?.PlayCount || Number(item.UserData?.Played || progressOf(item) > 0);
                    for (const genre of item.Genres ?? []) {
                        const key = searchTitle(genre);
                        watched.set(key, (watched.get(key) ?? 0) + plays);
                    }
                }
                const names = [...new Map(page.Items.filter(genre => genre.Name).map(({Name}) => [searchTitle(Name), Name])).values()]
                    .sort((a, b) => (watched.get(searchTitle(b)) ?? 0) - (watched.get(searchTitle(a)) ?? 0)).slice(0, 12);
                ctx.genreShelves = names.map(name => ctx.shelf(name, titleTypes, false, browse, "", life.signal, {
                    format: "genre", singlePage: true, params: {genres: name, fields},
                    accept: item => item.Genres?.some(value => searchTitle(value) === searchTitle(name))
                }));
                for (const shelf of ctx.genreShelves) genreRetry.before(shelf.section);
                genresLoaded = true;
                genreOutage.clear();
            }
            await Promise.all(ctx.genreShelves.map(shelf => shelf.load(true, quiet, bounded, true)));
        } catch {
            if (!quiet && ctx.active) genreOutage.show();
        }
    }
    async function refreshGenres() {
        await withinMovieLoad(signal => loadGenres(signal, false), life.signal);
        if (!ctx.active) return;
        renderHome();
    }
    const reloadResume = () => Promise.all([
        withinMovieLoad(signal => resumeShelf.load(true, true, signal, true), life.signal).then(() => { if (ctx.active) renderHome(); }),
        ctx.seriesView?.refreshProgress?.()
    ]);
    async function refreshHome(quiet = false) {
        if (loadingHome || !ctx.active) return;
        loadingHome = true;
        try {
            await withinMovieLoad(bounded => Promise.all([
                Promise.all([resumeShelf, favoriteShelf, recentShelf, tvShelf, moviesShelf, collectionsShelf]
                    .map(shelf => shelf.load(true, quiet, bounded, true))).then(async () => {
                        await loadGenres(bounded, quiet);
                        for (let page = 0; page < 3 && !bounded.aborted; page++) {
                            ctx.placeBrowseCards();
                            const missing = [tvShelf, moviesShelf].filter(shelf => shelf.section.hidden && !shelf.more.hidden);
                            if (!missing.length) break;
                            await Promise.all(missing.map(shelf => shelf.load(false, quiet, bounded, true)));
                        }
                    }),
                quiet ? undefined : ctx.updateDownloads(bounded),
                quiet ? ctx.seriesView?.refreshProgress?.() : undefined
            ]), life.signal, ctx.homeReady ? 9500 : homeBudget);
            if (!ctx.active) return;
            renderHome();
            if (!ctx.homeReady) {
                ctx.homeReady = true;
                skeleton.remove();
                browse.hidden = false;
                query.disabled = submit.disabled = false;
                homeStatus.textContent = "";
                // Downloads can receive focus while the catalogue is still loading.
                if (!ctx.downloadTray.contains(document.activeElement) &&
                    !document.activeElement?.matches("#view-title, .header-history[aria-disabled=true]") &&
                    (document.activeElement === entryFocus || document.activeElement === document.body || host.contains(document.activeElement)))
                    browse.focus({preventScroll: true});
                ctx.placeBrowseCards();
                try {
                    if (localStorage.getItem(uiKey(preferenceViewer) + ":open")) {
                        localStorage.removeItem(uiKey(preferenceViewer) + ":open");
                        openCustomise(customiseHome);
                    }
                } catch {}
                void movieCollections.load();
                void loadBecauseShelves();
            }
        } finally { loadingHome = false; }
    }
    const refreshOnFocus = () => { if (!document.hidden && !library.hidden && ctx.homeReady) void refreshHome(true); };
    window.addEventListener("focus", () => {
        ctx.queueVisibility();
        refreshOnFocus();
    }, {signal: life.signal});
    document.addEventListener("visibilitychange", refreshOnFocus, {signal: life.signal});
    // Customise Home: the banner, the order and visibility of rows, and the options for Continue watching and title pages.
    const customiseHome = button(t("Customise"), () => openCustomise(customiseHome));
    customiseHome.className = "movie-customise-home";
    customiseHome.setAttribute("aria-label", t("Customise Home"));
    customiseHome.prepend(icon("M4 6h10M18 6h2M4 12h2M10 12h10M4 18h12M20 18h0M14 4v4M8 10v4M16 16v4"));
    const customiseBar = el("div");
    customiseBar.className = "movie-customise-bar";
    customiseBar.append(customiseHome);
    browse.append(customiseBar);
    let appliedCards;
    const rowSections = () => ({
        continue: [resumeShelf.section], list: [favoriteShelf.section], recent: [recentShelf.section],
        series: [tvShelf.section], movies: [moviesShelf.section], collections: [collectionsShelf.section, movieCollections.container],
        genres: ctx.genreShelves.map(shelf => shelf.section)
    });
    function rebuildResumeCards() {
        resumeShelf.cards.clear();
        for (const item of resumeShelf.items) {
            const node = ctx.card(item, "resume");
            node.dataset.titleKey = titleKey(item);
            resumeShelf.cards.set(titleKey(item), node);
        }
        ctx.placeBrowseCards();
    }
    // Order and visibility only move and mark the shelves. placeBrowseCards still decides which shelves have cards.
    function applyHomeLayout() {
        const focused = document.activeElement, sections = rowSections();
        browse.dataset.bannerOff = String(!ctx.movieUi.banner);
        const wanted = ctx.movieUi.rows.flatMap(row => sections[row.id]);
        let next = genreRetry;
        for (let index = wanted.length - 1; index >= 0; index--) {
            if (wanted[index].nextElementSibling !== next) browse.insertBefore(wanted[index], next);
            next = wanted[index];
        }
        for (const row of ctx.movieUi.rows) for (const section of sections[row.id]) section.dataset.rowHidden = String(!row.visible);
        const cards = ctx.movieUi.resumeStyle + ctx.movieUi.spoilerBlur;
        resumeShelf.section.dataset.resumeStyle = ctx.movieUi.resumeStyle;
        if (appliedCards !== undefined && appliedCards !== cards) rebuildResumeCards();
        appliedCards = cards;
        if (focused?.isConnected && document.activeElement !== focused) focused.focus({preventScroll: true});
    }
    ctx.uiChanged = () => {
        applyHomeLayout();
        if (ctx.homeReady) renderHome();
        ctx.customiseHooks.refresh?.();
    };

    const openCustomise = createCustomise({host, life, ui: () => ctx.movieUi, currentNotice: () => ctx.uiNotice, saveUi: ctx.saveUi,
        hooks: ctx.customiseHooks, homeRowNames, titleSectionNames});
    applyHomeLayout();
    void ctx.readServerUi().then(saved => { if (saved && ctx.active) ctx.adoptUi(saved); });
    const homeLoad = refreshHome();
    largeBackdrop.addEventListener?.("change", renderHome, {signal: life.signal});
    // A page key moves to the same position on the next page. Side buttons keep their own focus.
    library.addEventListener("keydown", event => {
        const arrows = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[event.key];
        const pageSize = Number(getComputedStyle(event.target.closest?.(".movie-catalogue") ?? library).getPropertyValue("--movie-page-size")) || 5;
        const page = {PageUp: -pageSize, PageDown: pageSize}[event.key];
        const details = event.target.closest?.(".movie-continue-menu-button");
        const tile = event.target.closest?.(".movie-resume-card");
        const current = details ? tile.querySelector(".movie-card") : event.target;
        const navigate = ".movie-card, .movie-hero-actions button, .movie-hero-actions a, .movie-download-toggle, .movie-cast-action[data-person-id], .movie-person-page button, .movie-person-page a, .movie-customise-home";
        if ((!arrows && !page) || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
        const viewSection = ctx.seriesView?.section ?? (browse.hidden ? ctx.results : browse);
        if (!current.matches?.(navigate)) {
            if (innerWidth >= 1920 && arrows?.[1] && current.matches?.(".movie-series h2[tabindex='-1']")) {
                const target = arrows[1] < 0 ? viewSection.querySelector(".movie-title-back") :
                    [...viewSection.querySelectorAll(navigate)].find(node => !node.matches(".movie-title-back") && !node.closest("[hidden], [inert]"));
                if (target) { event.preventDefault(); target.focus(); }
            }
            return;
        }
        if (tile && (details ? arrows?.[1] === 1 : arrows?.[1] === -1)) {
            event.preventDefault();
            (details ? current : tile.querySelector(".movie-continue-menu-button")).focus({preventScroll: true});
            return;
        }
        const groups = [...viewSection.querySelectorAll(".movie-hero:not([hidden]) .movie-hero-slide:not([inert]) .movie-hero-actions, .movie-title-actions, .movie-shelf:not([hidden]):not([data-row-hidden=true]) .movie-cards, .movie-cast ul, .movie-person-films ul")]
            .flatMap(group => {
                const nodes = [...group.querySelectorAll(navigate)].filter(node =>
                    !node.closest("[hidden], [inert], [data-row-hidden=true]"));
                if (innerWidth < 1920 || !group.matches(".movie-cast ul, .movie-person-films ul")) return nodes.length ? [nodes] : [];
                const rows = new Map();
                for (const node of nodes) {
                    const y = node.closest("li").offsetTop;
                    if (!rows.has(y)) rows.set(y, []);
                    rows.get(y).push(node);
                }
                return [...rows.values()];
            });
        if (viewSection.matches(".movie-person-page")) {
            groups.unshift([...viewSection.querySelectorAll(":scope > button, .movie-person-body > button:not([hidden])")]);
        }
        if (viewSection === browse) groups.push([customiseHome]);
        if (!ctx.downloadTray.hidden) groups.push([ctx.downloadToggle]);
        const index = groups.findIndex(group => group.includes(current));
        if (index < 0) return;
        let target;
        if (page || arrows[0]) {
            const group = groups[index], position = group.indexOf(current) + (page || arrows[0]);
            target = group[page ? Math.min(group.length - 1, Math.max(0, position)) : position];
            if (page) event.preventDefault();
        }
        else {
            const x = current.getBoundingClientRect().left;
            const next = groups[index + arrows[1]];
            target = next?.reduce((best, node) =>
                Math.abs(node.getBoundingClientRect().left - x) < Math.abs(best.getBoundingClientRect().left - x) ? node : best);
        }
        if (!target) return;
        event.preventDefault();
        if (target.matches(".movie-card"))
            target.closest(".movie-shelf-lane")?.revealCard?.(target.closest(".movie-resume-card") ?? target);
        target.focus({ preventScroll: true });
        if (arrows?.[1] && target !== ctx.downloadToggle)
            (target.closest(".movie-shelf-lane") ?? target).scrollIntoView({block: "nearest"});
    });

    return Object.assign(ctx, {
        homeStatus, favoriteStatus, continueError,
        resumeShelf, favoriteShelf, recentShelf, tvShelf, moviesShelf, collectionsShelf,
        homeLoad, isFavorite, markFavorite, favoriteAction, renderHome, reloadResume, refreshHome
    });
}
