import { text as t } from "./strings.js";
import { button, el, icon } from "./movie-dom.js";
import { createServiceStatus } from "./service-status.js";
import { chainImages, lookupTitle, searchTitle, titleHue, tmdbIdOf } from "./movie-helpers.js";

if (!document.querySelector('link[href*="movie-collections.css"]')) {
    const link = document.createElement("link");
    link.rel = "stylesheet";
    link.href = new URL("./movie-collections.css", import.meta.url).href;
    document.head.append(link);
}

const isTitle = item => item && ["movie", "tv"].includes(item.kind) &&
    Number.isInteger(item.tmdb_id) && item.tmdb_id > 0 && item.tmdb_id <= 2147483647 &&
    typeof item.title === "string" && item.title.trim() &&
    ["available", "downloading", "missing"].includes(item.state);

function sortItems(items, order) {
    function compare(a, b) {
        const year = (a.year ?? Infinity) - (b.year ?? Infinity);
        const story = (a.collection_order ?? Infinity) - (b.collection_order ?? Infinity);
        return (order === "story" ? story || year : year || story) || a.tmdb_id - b.tmdb_id;
    }
    return [...items].sort(compare);
}

export function createMovieCollections(ctx) {
    const { host, session, life, preview, browse, boundedCall, searchLibrary } = ctx;
    const signal = life.signal;
    const container = el("div"), shelves = el("div"), status = el("p");
    container.className = "movie-collections-area";
    shelves.className = "movie-collections-area";
    status.className = "movie-visually-hidden";
    status.setAttribute("role", "status");
    const outage = createServiceStatus({
        detail: t("Reconnect to load film collections."),
        label: t("Retry film collections"),
        retry: load,
        focus: () => shelves.querySelector("h2") ?? browse,
        automatic: false
    });
    container.append(shelves, outage.card, status);
    const pending = new Set();
    let loading = false;

    function requestSheet(item, opener, onResult) {
        const dialog = el("dialog"), heading = el("h3", item.kind === "tv" ? t("Request this series") : t("Request this film"));
        const name = el("p", item.title), feedback = el("p"), actions = el("div");
        dialog.className = "movie-collection-sheet";
        heading.id = "movie-collection-request-title";
        name.id = "movie-collection-request-name";
        name.className = "movie-collection-sheet-name";
        dialog.setAttribute("aria-labelledby", heading.id);
        dialog.setAttribute("aria-describedby", name.id);
        feedback.className = "movie-collection-sheet-feedback";
        feedback.setAttribute("role", "status");
        actions.className = "movie-collection-sheet-actions";

        let busy = false;
        const restoreFocus = () => {
            if (opener.isConnected && !browse.hidden && (document.activeElement === document.body ||
                dialog.contains(document.activeElement))) opener.focus({preventScroll: true});
        };
        function close() {
            dialog.close();
            restoreFocus();
        }
        const cancel = button(t("Cancel"), () => { if (!busy) close(); });
        cancel.className = "movie-collection-sheet-cancel";
        cancel.autofocus = true;
        const confirm = button(t("Request"), async () => {
            if (busy) return;
            busy = true;
            pending.add(item);
            status.textContent = "";
            cancel.setAttribute("aria-disabled", "true");
            confirm.setAttribute("aria-disabled", "true");
            feedback.textContent = t("Requesting…");
            let result;
            try {
                result = await boundedCall(signal, "MovieCollectionRequest", item.kind, item.tmdb_id);
            } catch {
                // A timeout can leave the request unconfirmed.
            } finally {
                pending.delete(item);
            }
            if (signal.aborted) return;
            if (result?.kind === item.kind && result.tmdb_id === item.tmdb_id &&
                ["pending", "approved", "requested", "existing", "available"].includes(result.state)) {
                close();
                onResult(result.state);
                return;
            }
            const notice = result?.state === "no_seasons" ? t("There are no seasons to request.") :
                t("Could not confirm the request. Try again.");
            (dialog.open ? feedback : status).textContent = notice;
            confirm.removeAttribute("aria-disabled");
            cancel.removeAttribute("aria-disabled");
            busy = false;
        });
        confirm.className = "movie-collection-sheet-confirm";
        dialog.addEventListener("cancel", event => {
            event.preventDefault();
            if (!busy) close();
        });
        dialog.addEventListener("keydown", event => {
            if (event.key !== "Tab") return;
            event.preventDefault();
            (document.activeElement === cancel ? confirm : cancel).focus();
        });
        dialog.addEventListener("close", () => { restoreFocus(); dialog.remove(); });
        signal.addEventListener("abort", close, {once: true});
        dialog.addEventListener("close", () => signal.removeEventListener("abort", close), {once: true});
        actions.append(cancel, confirm);
        dialog.append(heading, name, feedback, actions);
        host.append(dialog);
        opener.focus({preventScroll: true});
        dialog.showModal();
        cancel.focus({preventScroll: true});
    }

    async function openTitle(item, opener) {
        const type = item.kind === "tv" ? "Series" : "Movie";
        const title = lookupTitle({...item, id: item.tmdb_id}, type);
        if (item.state !== "available") {
            ctx.openSeries(title, opener);
            return;
        }
        opener.focus({preventScroll: true});
        let local;
        try {
            const {Items} = await searchLibrary("Items", {
                userId: session.user, recursive: true, includeItemTypes: type, searchTerm: searchTitle(item.title),
                fields: "Overview,ProviderIds,MediaStreams", limit: 30
            }, undefined, signal);
            const candidates = Items.filter(entry => entry.Type === type && !entry.IsMissing && entry.LocationType !== "Virtual");
            local = candidates.find(entry => tmdbIdOf(entry) === String(item.tmdb_id)) ??
                candidates.find(entry => !tmdbIdOf(entry) && entry.ProductionYear === item.year &&
                    searchTitle(entry.Name).toLowerCase() === searchTitle(item.title).toLowerCase());
        } catch {
            // Metadata can still open if the library lookup fails.
        }
        if (ctx.active && !browse.hidden && document.activeElement === opener) ctx.openSeries(local ?? title, opener);
    }

    function collectionCard(item, addOwned) {
        const artwork = el("span"), caption = el("span"), name = el("span", item.title);
        const badge = el("span"), check = el("span");
        const card = button("", () => {
            const state = card.dataset.collectionState;
            if (state === "missing") {
                if (pending.has(item)) return;
                requestSheet(item, card, result => {
                    if (result === "available") item.state = "available";
                    sync(result === "existing" ? "existing" : result === "available" ? "available" : "requested");
                    if (result !== "existing") addOwned();
                    status.textContent = result === "available" ? t("{0} is on the server.", item.title) :
                        result === "existing" ? t("{0} is already on the server or requested.", item.title) :
                            t("Requested {0}.", item.title);
                });
            } else if (state === "available" || state === "downloading") void openTitle(item, card);
        });
        card.className = "movie-card movie-collection-card";
        card.dataset.tmdbId = String(item.tmdb_id);
        artwork.className = "movie-art";
        artwork.setAttribute("aria-hidden", "true");
        artwork.style.setProperty("--art-hue", titleHue(item.title));
        artwork.dataset.initial = [...item.title.trim()][0].toUpperCase();
        if (item.poster) {
            const img = el("img");
            img.alt = "";
            img.loading = "lazy";
            img.decoding = "async";
            img.referrerPolicy = "no-referrer";
            chainImages(img, [item.poster]);
            artwork.append(img);
        }
        check.className = "movie-card-find movie-card-owned";
        check.append(icon("m5 12 4 4L19 6"));
        badge.className = "movie-collection-request-badge";
        artwork.append(check, badge);
        caption.className = "movie-caption";
        name.className = "movie-card-name";
        caption.append(name);
        if (item.year) caption.append(el("small", String(item.year)));
        card.append(artwork, caption);

        function sync(state) {
            card.dataset.collectionState = state;
            card.setAttribute("aria-label", state === "available" ? item.title :
                state === "missing" ? t("{0}, not on the server", item.title) :
                    state === "existing" ? t("{0}, already on the server or requested", item.title) :
                        t("{0}, requested", item.title));
            check.hidden = state !== "available";
            badge.hidden = state === "available";
            badge.textContent = state === "missing" ? t("Not on the server") :
                state === "existing" ? t("Already available or requested") : t("Requested");
            if (state === "requested" || state === "existing") card.setAttribute("aria-disabled", "true");
        }
        sync(item.state);
        return card;
    }

    function buildGroup(group, items, order) {
        const section = el("section"), header = el("div"), heading = el("h2", group.name);
        const count = el("span"), rows = el("div"), lanes = el("div");
        section.className = "movie-shelf movie-collection-group";
        section.dataset.format = "franchise";
        header.className = "movie-collection-header";
        heading.tabIndex = -1;
        count.className = "movie-collection-count";
        rows.className = "movie-cards";
        lanes.className = "movie-shelf-lanes";
        let owned = items.filter(item => item.state !== "missing").length;
        const syncCount = () => { count.textContent = t("{0} of {1} on the server", owned, items.length); };
        syncCount();
        header.append(heading, count);
        const cards = new Map(items.map(item => [item, collectionCard(item, () => { owned++; syncCount(); })]));
        const released = sortItems(items, "release"), story = sortItems(items, "story");
        const sorted = order === "story" ? story : released;
        rows.append(...sorted.map(item => cards.get(item)));
        const {lane, update, reset} = ctx.shelfLane(rows, group.name, signal);
        const arrows = lane.querySelectorAll(".movie-shelf-arrow");
        arrows[0].setAttribute("aria-label", t("Previous titles in {0}", group.name));
        arrows[1].setAttribute("aria-label", t("Next titles in {0}", group.name));
        if (released.some((item, index) => item !== story[index])) {
            const sort = el("div");
            sort.className = "movie-collection-sort";
            const sorts = [["release", t("Release order"), released], ["story", t("Story order"), story]];
            for (const [key, label, orderItems] of sorts) {
                const control = button(label, () => {
                    if (order === key) return;
                    order = key;
                    for (const node of sort.children) node.setAttribute("aria-pressed", String(node === control));
                    rows.append(...orderItems.map(item => cards.get(item)));
                    reset();
                    update();
                });
                control.className = "movie-collection-sort-btn";
                control.setAttribute("aria-pressed", String(order === key));
                sort.append(control);
            }
            header.append(sort);
        }
        lanes.append(lane);
        section.append(header, lanes);
        return {section, update};
    }

    async function load() {
        if (preview || !ctx.active || loading) return;
        loading = true;
        try {
            const data = await boundedCall(signal, "MovieCollections");
            if (!ctx.active) return;
            if (!Array.isArray(data?.collections)) throw new TypeError("Invalid movie collections");
            const groups = [];
            for (const group of data.collections) {
                if (!group || typeof group.name !== "string" || !group.name.trim() || !Array.isArray(group.items)) continue;
                const items = group.items.filter(isTitle);
                if (items.length >= 2) groups.push(buildGroup(group, items, data.order));
            }
            shelves.append(...groups.map(group => group.section));
            groups.forEach(group => group.update());
            outage.clear();
        } catch {
            if (ctx.active) outage.show();
        } finally {
            loading = false;
        }
    }

    return {container, load};
}
