import { text as t } from "./strings.js";
import { button, el, icon } from "./movie-dom.js";
import { createServiceStatus } from "./service-status.js";
import { chainImages, isShortMovie, playedAt, quietMotion, seriesCardItem, titleKey } from "./movie-helpers.js";
import { sameDownloadedTitle } from "./movie-downloads-data.js";

/** Search results stand in rows of two full pages on a wide window. */
export const resultsPerRow = 14;

export function createMovieShelves(ctx) {
    const { session, life, preview, shelfStatus, request, searchLibrary } = ctx;

    // Reading a size after changing any row makes the browser style the whole page again, so a group of rows goes through
    // each step together: read, change, read, change (1 Jan 2027: row by row, the Movies search froze on phones).
    function updateLanes(steps) {
        const shown = steps.filter(step => step.read());
        for (const step of shown) step.fit();
        const places = shown.map(step => step.measure());
        shown.forEach((step, index) => step.mark(places[index]));
    }
    const laneSteps = new WeakMap();
    const laneSizes = globalThis.ResizeObserver ? new ResizeObserver(entries => {
        const steps = entries.map(entry => laneSteps.get(entry.target)).filter(Boolean);
        for (const step of steps) step.cancel();
        updateLanes(steps);
    }) : null;

    function shelfLane(rows, title, signal, related = false) {
        const lane = el("div"), viewport = el("div");
        lane.className = "movie-shelf-lane";
        viewport.className = "movie-shelf-scroll";
        lane.append(viewport);
        viewport.append(rows);
        let animation = 0, destination, pageSize = 5;
        const cancel = () => { cancelAnimationFrame(animation); animation = 0; destination = undefined; };
        const maxScroll = () => viewport.scrollWidth - viewport.clientWidth;
        const step = () => rows.firstElementChild ?
            parseFloat(getComputedStyle(rows.firstElementChild).width) + parseFloat(getComputedStyle(rows).columnGap) : 0;
        function slide(target, immediate = false) {
            const from = viewport.scrollLeft;
            cancel();
            destination = Math.max(0, Math.min(target, maxScroll()));
            const finish = () => {
                if (related) {
                    const {first, last} = markVisible();
                    if (!immediate && first && Math.abs(viewport.scrollLeft - from) > 1) {
                        const index = card => Array.prototype.indexOf.call(rows.children, card) + 1;
                        shelfStatus.textContent = t("Showing titles {0} to {1} of {2}.", index(first), index(last), rows.childElementCount);
                    }
                }
                cancel();
            };
            if (immediate || quietMotion() || Math.abs(destination - from) <= 1) {
                viewport.scrollLeft = destination;
                finish();
                return;
            }
            const started = performance.now();
            const tick = now => {
                const t = quietMotion() ? 1 : Math.min(1, (now - started) / (related ? 230 : 410));
                const eased = t * t * (3 - 2 * t);
                viewport.scrollLeft = from + (destination - from) * eased;
                if (t < 1) animation = requestAnimationFrame(tick);
                else finish();
            };
            animation = requestAnimationFrame(tick);
        }
        const arrows = [-1, 1].map(direction => {
            const arrow = button("", () => {
                if (arrow.getAttribute("aria-disabled") !== "true")
                    slide((destination ?? viewport.scrollLeft) + direction * pageSize * step());
            });
            arrow.className = "movie-shelf-arrow";
            arrow.setAttribute("aria-label", (direction < 0 ? t("Previous ") : t("Next ")) + title.toLowerCase());
            arrow.append(icon(direction < 0 ? "m15 5-7 7 7 7" : "m9 5 7 7-7 7"));
            return arrow;
        });
        lane.append(...arrows);
        function measure() {
            const start = viewport.scrollLeft, width = viewport.clientWidth;
            const full = Array.from(rows.children, node => {
                const left = node.offsetLeft;
                return left >= start - 1 && left + node.offsetWidth <= start + width + 1;
            });
            return {nodes: [...rows.children], full, atStart: start < 1, atEnd: start >= viewport.scrollWidth - width - 1};
        }
        function mark({nodes, full, atStart, atEnd}) {
            const first = full.indexOf(true), last = full.lastIndexOf(true);
            nodes.forEach((node, index) => {
                const edge = !full[index] ? "peek" : index === first ? "first" : index === last ? "last" : "middle";
                if (node.dataset.edge !== edge) node.dataset.edge = edge;
                const tab = full[index] ? 0 : -1;
                if (related && node.tabIndex !== tab) node.tabIndex = tab;
            });
            [atStart, atEnd].forEach((off, index) => {
                if (arrows[index].getAttribute("aria-disabled") === String(off)) return;
                arrows[index].setAttribute("aria-disabled", String(off));
                arrows[index].tabIndex = off ? -1 : 0;
            });
            return {first: nodes[first], last: nodes[last]};
        }
        const markVisible = () => mark(measure());
        // A hidden row has no sizes. Its observer calls again once it shows.
        function read() {
            if (laneSizes && !viewport.clientWidth) return false;
            if (!CSS.supports("width", "1cqi")) {
                if (ctx.catalogue.clientWidth) ctx.catalogue.style.setProperty("--movie-row-width", `${ctx.catalogue.clientWidth}px`);
                if (viewport.clientWidth) lane.style.setProperty("--movie-row-width", `${viewport.clientWidth}px`);
            }
            pageSize = Number(getComputedStyle(viewport).getPropertyValue("--movie-page-size")) || 5;
            return true;
        }
        function fit() {
            const count = rows.childElementCount;
            const overflow = count > pageSize;
            const empty = String(overflow ? (pageSize - count % pageSize) % pageSize : 0);
            if (lane.dataset.overflow !== String(overflow)) lane.dataset.overflow = String(overflow);
            if (rows.style.getPropertyValue("--empty-slots") !== empty) rows.style.setProperty("--empty-slots", empty);
            if (arrows.includes(document.activeElement) && (!overflow || getComputedStyle(arrows[0]).display === "none"))
                (rows.querySelector(".movie-card") ?? lane.closest("section")?.querySelector("h2") ?? ctx.query).focus({preventScroll: true});
        }
        const steps = {cancel, read, fit, measure, mark};
        const update = () => updateLanes([steps]);
        function reveal(node, immediate = false, nearest = false) {
            if (immediate) cancel();
            const left = node.offsetLeft, start = immediate ? viewport.scrollLeft : destination ?? viewport.scrollLeft;
            if (left >= start - 1 && left + node.offsetWidth <= start + viewport.clientWidth + 1) return;
            const index = Array.prototype.indexOf.call(rows.children, node);
            const target = nearest && !related ? (left < start ? left : left + node.offsetWidth - viewport.clientWidth) :
                Math.floor(index / pageSize) * pageSize * step();
            slide(target, immediate);
        }
        lane.revealCard = (node, nearest) => reveal(node, true, nearest);
        if (related) {
            viewport.addEventListener("mousedown", event => {
                if (event.target.closest('.movie-card[data-edge="peek"]')) event.preventDefault();
            }, {capture: true, signal});
            viewport.addEventListener("click", event => {
                const node = event.target.closest('.movie-card[data-edge="peek"]');
                if (!node) return;
                event.preventDefault();
                event.stopPropagation();
                const direction = node.offsetLeft < viewport.scrollLeft - 1 ? -1 : 1;
                slide((destination ?? viewport.scrollLeft) + direction * pageSize * step());
            }, {capture: true, signal});
        }
        laneSteps.set(viewport, steps);
        if (laneSizes) laneSizes.observe(viewport);
        else window.addEventListener("resize", update, {signal});
        signal.addEventListener("abort", () => { cancel(); laneSizes?.unobserve(viewport); }, {once: true});
        viewport.addEventListener("scroll", markVisible, {passive: true});
        viewport.addEventListener("pointerdown", cancel);
        viewport.addEventListener("wheel", cancel, {passive: true});
        rows.addEventListener("focusin", event => {
            const tile = event.target.closest(".movie-resume-card") ?? event.target.closest(".movie-card");
            if (tile?.parentElement === rows && !related) reveal(tile);
        });
        lane.addEventListener("keydown", event => {
            if (!arrows.includes(event.target) || !["PageUp", "PageDown"].includes(event.key)) return;
            event.preventDefault();
            arrows[event.key === "PageDown" ? 1 : 0].click();
        });
        // Scrolling marks the cards again; a row that never moved needs nothing.
        const reset = () => { cancel(); if (viewport.scrollLeft) viewport.scrollLeft = 0; };
        return {lane, steps, update, reset};
    }

    const browseShelves = [];
    ctx.browseShelves = browseShelves;
    ctx.pendingCards = new Map();

    function resetHomeShelves() {
        for (const shelf of browseShelves) shelf.resetScroll();
    }

    function placeBrowseCards() {
        const visible = new Map(), placed = new Set();
        const owned = browseShelves.flatMap(shelf => shelf.items.map(seriesCardItem));
        const focused = document.activeElement;
        const pendingTitle = ctx.pendingCards.get(focused?.dataset.titleKey)?.job.item;
        const nextPending = new Map();
        const queued = [...ctx.downloadRows.values()].map(row => row.job).filter(Boolean);
        for (const entry of ctx.pendingCards.values()) {
            const current = ctx.downloadItems.find(item => item?.name === entry.job.release);
            if (current?.state !== "Finished" && !(current?.progress >= 1)) continue;
            // The media library can discover a completed file after the transfer ends.
            entry.importUntil ??= Date.now() + 60000;
            if (Date.now() < entry.importUntil) queued.push(entry.job);
        }
        for (const job of ctx.trackedDownloads.values()) {
            if (Date.now() - job.queuedAt < 15000 && !job.last && !queued.some(entry => entry.item.Id === job.item.Id))
                queued.unshift(job);
        }
        queued.sort((a, b) => Number(Boolean(b.item.TmdbPoster)) - Number(Boolean(a.item.TmdbPoster)));
        for (const job of queued) {
            if (owned.some(item => sameDownloadedTitle(job.item, item)) ||
                [...nextPending.values()].some(entry => sameDownloadedTitle(job.item, entry.job.item))) continue;
            const saved = [...ctx.pendingCards.values()].find(entry => sameDownloadedTitle(job.item, entry.job.item));
            const entry = saved ?? {job};
            const previousPoster = entry.poster;
            const selected = !job.item.TmdbPoster && previousPoster ? {...job, item: {...job.item, TmdbPoster: previousPoster}} : job;
            entry.job = selected;
            entry.poster = selected.item.TmdbPoster;
            entry.node ??= ctx.card(selected.item, "recent", undefined, entry);
            if (saved && selected.item.TmdbPoster !== previousPoster)
                chainImages(entry.node.querySelector("img"), selected.item.TmdbPoster ? [selected.item.TmdbPoster] : []);
            ctx.updateCardDownload(entry.node, selected);
            nextPending.set(entry.node.dataset.titleKey, entry);
        }
        ctx.pendingCards = nextPending;
        const reserved = new Set([...ctx.favoriteShelf.cards.keys(), ...ctx.recentShelf.cards.keys(), ...ctx.collectionsShelf.cards.keys()]);
        const genreCards = new Map();
        for (const shelf of ctx.genreShelves) {
            const available = [...shelf.cards.keys()].filter(key => !reserved.has(key)).slice(-8);
            if (available.length < 4 || genreCards.size === 3) continue;
            genreCards.set(shelf, new Set(available));
            for (const key of available) reserved.add(key);
        }
        let focusKey, fallback, originalShelf;
        for (const shelf of browseShelves) {
            const {section, heading, rows, cards, resume, format} = shelf;
            if (rows.contains(focused)) {
                focusKey = focused.dataset.titleKey;
                fallback = heading;
                originalShelf = shelf;
            } else if (section.contains(focused)) fallback = heading;
            const keep = new Set();
            if (shelf === ctx.recentShelf) for (const entry of ctx.pendingCards.values()) keep.add(entry.node);
            for (const [key, node] of cards) {
                if (format === "genre" && !genreCards.get(shelf)?.has(key)) continue;
                // Series and Movies hold the whole library; left with what the other rows did not show, they stood nearly empty.
                const whole = resume || format === "catalogue";
                if (!whole && placed.has(key)) continue;
                if (!whole) placed.add(key);
                visible.set(key, node);
                keep.add(node);
            }
            for (const node of [...rows.children])
                if (!keep.has(node)) node.remove();
            let next = rows.firstElementChild;
            for (const node of keep) {
                if (node !== next) rows.insertBefore(node, next);
                next = node.nextElementSibling;
            }
            section.hidden = !keep.size && !shelf.failed && focused !== heading;
        }
        updateLanes(browseShelves.map(shelf => shelf.steps));
        if (fallback && (document.activeElement === document.body || !focused.isConnected || focused.closest("[hidden]"))) {
            const original = originalShelf?.cards.get(focusKey);
            const imported = pendingTitle && owned.find(item => sameDownloadedTitle(pendingTitle, item));
            const replacement = original?.isConnected ? original : visible.get(focusKey) ?? visible.get(imported?.Id);
            const control = replacement?.matches(".movie-resume-card")
                ? replacement.querySelector(focused.matches(".movie-continue-menu-button") ? ".movie-continue-menu-button" : ".movie-card")
                : replacement;
            (control || (!fallback.closest("[hidden]") ? fallback : ctx.submit)).focus({preventScroll: true});
        }
    }

    function shelf(title, type, resume = false, parent = ctx.browse, term = "", signal = life.signal, extra = {}) {
        const grid = parent !== ctx.browse, section = el("section"), heading = el("h2", title), rows = el("div");
        section.className = "movie-shelf";
        rows.className = "movie-cards";
        const format = extra.format ?? (resume ? "resume" : "catalogue");
        section.dataset.format = format;
        const more = button(t("Show more"), () => void load(offset === 0));
        more.className = "movie-more";
        more.setAttribute("aria-label", t("Show more ") + title.toLowerCase());
        heading.tabIndex = -1;
        const cards = new Map();
        const outage = createServiceStatus({
            detail: term ? t("Reconnect to search your movie library.") : t("Reconnect to load this shelf."),
            label: term ? t("Retry library search") : t("Retry ") + title.toLowerCase(),
            retry: () => load(offset === 0), focus: () => section.hidden ? ctx.submit : heading, automatic: true
        });
        const state = { section, heading, rows, more, cards, resume, format, load, items: [] };
        const lanes = el("div");
        lanes.className = "movie-shelf-lanes";
        section.append(heading, lanes, outage.card); parent.append(section);
        if (!grid) {
            browseShelves.push(state);
            const {lane, steps, reset} = shelfLane(rows, title, signal);
            lanes.append(lane);
            state.steps = steps;
            state.resetScroll = reset;
            // The next titles load while the last ones come into view.
            const viewport = lane.querySelector(".movie-shelf-scroll");
            viewport.addEventListener("scroll", () => {
                if (!more.hidden && viewport.scrollLeft + 2 * viewport.clientWidth >= viewport.scrollWidth) void load(false);
            }, {passive: true});
        } else section.append(more);
        let offset = 0, busy = false, searchRow, searchLane;
        async function load(reset, quiet = false, bounded = signal, batch = false) {
            if (busy || !ctx.active) return;
            const filled = new Set();
            busy = true; more.setAttribute("aria-disabled", "true");
            const previousItems = state.items;
            try {
                const fetchPage = batch ? request : searchLibrary;
                const params = {userId: session.user,
                    recursive:true, includeItemTypes:type, startIndex:reset ? 0 : offset, limit:20, enableUserData:true, enableImages:true, enableImageTypes:"Primary,Thumb,Backdrop,Logo", imageTypeLimit:1,
                    ...(term ? {searchTerm:term, fields:"MediaStreams"} : {}),
                    ...(resume ? {mediaTypes:"Video"} : {sortBy:"SortName",sortOrder:"Ascending"}),
                    ...extra.params};
                const [page, episodes, nextUp] = await Promise.all([
                    extra.page?.() ?? fetchPage(resume ? "UserItems/Resume" : "Items", params, undefined, bounded),
                    // Jellyfin's Resume feed honours hidden library preferences and can be filled by films.
                    resume && !preview ? request("Items", {...params, includeItemTypes: "Episode",
                        filters: "IsResumable", sortBy: "DatePlayed", sortOrder: "Descending"}, undefined, bounded).catch(() => null) : null,
                    resume ? request("Shows/NextUp", {userId: session.user, fields: params.fields, limit: params.limit,
                        enableResumable: false, disableFirstEpisode: true, enableUserData: true}, undefined, bounded).catch(() => null) : null
                ]);
                if (!ctx.active || signal.aborted) return;
                // A completed toggle replaces the list while an older shelf request can still be in flight.
                if ((format === "favorites" || resume) && state.items !== previousItems) return;
                if (!Array.isArray(page?.Items)) throw Error("Invalid library page");
                const episodeItems = Array.isArray(episodes?.Items) ? episodes.Items.filter(item => item.Type === "Episode") : [];
                let items = [...page.Items, ...episodeItems].filter(item =>
                    type.split(",").includes(item.Type) && (!extra.accept || extra.accept(item)));
                if (resume) {
                    items = items.filter(item => !isShortMovie(item.RunTimeTicks));
                    items.sort((a, b) => playedAt(b) - playedAt(a));
                    const seen = new Set();
                    items = items.filter(item => {
                        const key = titleKey(item);
                        if (seen.has(key)) return false;
                        seen.add(key);
                        return true;
                    });
                    const upcoming = [];
                    for (const item of Array.isArray(nextUp?.Items) ? nextUp.Items : []) {
                        if (item.Type !== "Episode" || !item.SeriesId || item.IsMissing || item.LocationType === "Virtual" || isShortMovie(item.RunTimeTicks) ||
                            item.UserData?.Played || seen.has(titleKey(item))) continue;
                        seen.add(titleKey(item));
                        upcoming.push({...item, FamilyHubNextUp: true});
                    }
                    const dated = await Promise.all(upcoming.map(async item => {
                        // The series may have a newer play date than its upcoming episode.
                        const history = preview ? null : await request("Items", {userId: session.user,
                            parentId: item.SeriesId, recursive: true, includeItemTypes: "Episode", filters: "IsPlayed",
                            enableUserData: true, sortBy: "DatePlayed", sortOrder: "Descending", limit: 1
                        }, undefined, bounded).catch(() => null);
                        return [item, Math.max(playedAt(item), playedAt(history?.Items?.[0] ?? {}))];
                    }));
                    if (!ctx.active || signal.aborted || bounded.aborted || state.items !== previousItems) return;
                    items = [...items.map(item => [item, playedAt(item)]), ...dated]
                        .sort((a, b) => b[1] - a[1]).slice(0, params.limit).map(([item]) => item);
                }
                if (reset && !grid && state.loaded && !state.failed &&
                    JSON.stringify(state.items.slice(0, items.length)) === JSON.stringify(items) &&
                    (offset > page.Items.length ? quiet : state.items.length === items.length)) return;
                if (reset) { offset = 0; cards.clear(); }
                state.items = reset ? items : [...state.items, ...items];
                const wasFocused = document.activeElement === more;
                let first;
                for (const item of items) {
                    const key = titleKey(item);
                    if (cards.has(key)) continue;
                    const node = ctx.card(item, format);
                    node.dataset.titleKey = key;
                    cards.set(key, node);
                    if (grid) {
                        if (!searchRow || searchRow.childElementCount === resultsPerRow) {
                            searchRow = el("div");
                            searchRow.className = "movie-cards";
                            searchLane = shelfLane(searchRow, `${title}, row ${lanes.childElementCount + 1}`, signal);
                            lanes.append(searchLane.lane);
                        }
                        searchRow.append(node);
                        filled.add(searchLane.steps);
                    }
                    first ??= node;
                }
                updateLanes([...filled]);
                offset += page.Items.length;
                more.hidden = extra.singlePage || !page.Items.length || offset >= (page.TotalRecordCount ?? offset);
                more.textContent = t("Show more");
                more.setAttribute("aria-label", t("Show more ") + title.toLowerCase());
                state.loaded = true;
                state.failed = false;
                outage.clear();
                if (!grid && !batch) ctx.renderHome();
                if (grid) section.hidden = !cards.size;
                if (term && reset) {
                    ctx.searchCount = cards.size;
                    if (!cards.size) {
                        if (!extra.noMatch?.()) { ctx.stopSearchProgress(); ctx.announceResults(0, true); }
                        if (wasFocused) ctx.submit.focus();
                        return;
                    }
                    if (!extra.match || items.some(extra.match) || !extra.noMatch?.()) {
                        ctx.stopSearchProgress();
                        ctx.announceResults();
                    }
                }
                if (wasFocused) {
                    const firstCard = first?.matches(".movie-card") ? first : first?.querySelector(".movie-card");
                    (firstCard?.isConnected ? firstCard : section.hidden ? ctx.submit : heading).focus();
                }
            } catch {
                if (ctx.active && !signal.aborted && !quiet) {
                    state.failed = true;
                    section.hidden = false;
                    outage.show();
                    if (document.activeElement === more) outage.card.querySelector("button").focus({preventScroll: true});
                    more.hidden = true;
                    if (!extra.noMatch?.() && term) ctx.stopSearchProgress();
                }
            } finally { busy = false; more.removeAttribute("aria-disabled"); }
        }
        more.hidden = true;
        if (grid) void load(true);
        else section.hidden = true;
        return state;
    }

    return Object.assign(ctx, { shelfLane, updateLanes, resetHomeShelves, placeBrowseCards, shelf });
}
