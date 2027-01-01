import { text as t } from "./strings.js";
import { button, el } from "./movie-dom.js";
import { lookupTitle, searchTitle, tmdbIdOf } from "./movie-helpers.js";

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
    const { session, life, preview, browse, boundedCall, searchLibrary } = ctx;
    const signal = life.signal;
    const container = el("div");
    container.className = "movie-collections-area";
    // Franchise shelves are optional: a failed load never raises a server banner. It tries again quietly, a few times.
    let attempts = 0, retryTimer = 0;
    signal.addEventListener("abort", () => clearTimeout(retryTimer), {once: true});
    let loading = false;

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

    function collectionCard(item) {
        const title = lookupTitle({...item, id: item.tmdb_id}, item.kind === "tv" ? "Series" : "Movie");
        title.FamilyHubOwned = item.state === "available";
        const card = ctx.card(title, "franchise", () => void openTitle(item, card));
        card.dataset.tmdbId = String(item.tmdb_id);
        if (item.state === "downloading") {
            const badge = el("span", t("Requested"));
            badge.className = "movie-card-new";
            card.querySelector(".movie-card-find").replaceWith(badge);
            card.setAttribute("aria-label", t("{0}, requested", item.title));
        }
        return card;
    }

    function buildGroup(group, items, order) {
        const section = el("section"), header = el("div"), heading = el("h2", group.name);
        const rows = el("div"), lanes = el("div");
        section.className = "movie-shelf movie-collection-group";
        section.dataset.format = "franchise";
        header.className = "movie-collection-header";
        heading.tabIndex = -1;
        rows.className = "movie-cards";
        lanes.className = "movie-shelf-lanes";
        header.append(heading);
        const cards = new Map(items.map(item => [item, collectionCard(item)]));
        const released = sortItems(items, "release"), story = sortItems(items, "story");
        const sorted = order === "story" ? story : released;
        rows.append(...sorted.map(item => cards.get(item)));
        const {lane, steps, update, reset} = ctx.shelfLane(rows, group.name, signal);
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
        return {section, steps};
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
            container.append(...groups.map(group => group.section));
            ctx.updateLanes(groups.map(group => group.steps));
            attempts = 0;
        } catch {
            if (ctx.active && !signal.aborted && attempts++ < 3) retryTimer = setTimeout(load, 15000 * attempts);
        } finally {
            loading = false;
        }
    }

    return {container, load};
}
