import { text as t } from "./strings.js";
import { button, el, icon } from "./movie-dom.js";
import { createServiceStatus } from "./service-status.js";
import { timeoutSignal } from "./movie-preferences.js";
import { chainImages, titleHue } from "./movie-helpers.js";

// Inject the stylesheet once per document when this module is first imported.
if (!document.querySelector('link[href*="movie-collections.css"]')) {
    const link = document.createElement("link");
    link.rel = "stylesheet";
    link.href = new URL("./movie-collections.css", import.meta.url).href;
    document.head.append(link);
}

// Franchise shelves drawn on the Movies & TV home, loaded lazily after the first shelves paint.
// Each group shows owned cards normally and missing cards with a muted poster + request badge.
// Activating a missing card opens a confirm sheet that POSTs /api/movies/collections/request.

export function createMovieCollections(ctx) {
    const { host, session, life, preview, homeStatus } = ctx;

    // ── Fetch collections from the server ────────────────────────────────────
    // Uses the FamilyHub session base (not Jellyfin) with cookie-auth + CSRF.
    async function fetchCollections(signal) {
        if (preview) return null; // layout preview has no server
        const url = new URL("api/movies/collections", session.media_url);
        url.searchParams.set("limit", "24");
        const response = await fetch(url, {
            credentials: "same-origin",
            headers: { "X-FamilyHub-Csrf": "1" },
            signal
        });
        if (!response.ok) throw Object.assign(Error("collections unavailable"), { status: response.status });
        const data = await response.json();
        if (!Array.isArray(data?.collections)) throw new TypeError("Invalid collections response");
        return data;
    }

    async function postRequest(kind, tmdbId, signal) {
        const url = new URL("api/movies/collections/request", session.media_url);
        const response = await fetch(url, {
            method: "POST",
            credentials: "same-origin",
            headers: { "Content-Type": "application/json", "X-FamilyHub-Csrf": "1" },
            body: JSON.stringify({ kind, tmdb_id: tmdbId }),
            signal
        });
        if (!response.ok) {
            const body = await response.json().catch(() => ({}));
            throw Object.assign(Error(body.error || "request failed"), { status: response.status });
        }
        return response.json();
    }

    // ── Confirm sheet ────────────────────────────────────────────────────────
    // A small <dialog> that sits above the page and POSTs the request.
    // Focus stays on the card button after close; sheet result announced via homeStatus.
    function buildRequestSheet(item, cardButton) {
        const dialog = document.createElement("dialog");
        dialog.className = "movie-collection-sheet";
        const title = el("h3", t("Request this film"));
        const name = el("p", item.title);
        name.className = "movie-collection-sheet-name";
        const actions = el("div");
        actions.className = "movie-collection-sheet-actions";
        let busy = false;

        const cancel = button(t("Cancel"), () => {
            dialog.close();
            cardButton.focus({ preventScroll: true });
        });
        cancel.className = "movie-collection-sheet-cancel";

        const confirm = button(t("Request"), async () => {
            if (busy) return;
            busy = true;
            confirm.setAttribute("aria-disabled", "true");
            confirm.textContent = t("Requesting\u2026");
            try {
                await postRequest(item.kind, item.tmdb_id, timeoutSignal(10000));
                dialog.close();
                // Update card state without a full reload
                cardButton.dataset.collectionState = "downloading";
                const badge = cardButton.querySelector(".movie-collection-request-badge");
                if (badge) badge.textContent = t("Requested");
                homeStatus.textContent = t("Requested {0}.", item.title);
                cardButton.focus({ preventScroll: true });
            } catch {
                confirm.removeAttribute("aria-disabled");
                confirm.textContent = t("Request");
                busy = false;
                homeStatus.textContent = t("Could not send the request. Try again.");
                dialog.close();
                cardButton.focus({ preventScroll: true });
            }
        });
        confirm.className = "movie-collection-sheet-confirm";

        actions.append(cancel, confirm);
        dialog.append(title, name, actions);

        // Trap focus inside sheet; Escape closes and restores card focus
        dialog.addEventListener("keydown", event => {
            if (event.key === "Escape") {
                dialog.close();
                cardButton.focus({ preventScroll: true });
                event.preventDefault();
                return;
            }
            if (event.key === "Tab") {
                const focusable = [...dialog.querySelectorAll("button:not([aria-disabled='true'])")];
                if (!focusable.length) return;
                const first = focusable[0], last = focusable[focusable.length - 1];
                if (event.shiftKey && document.activeElement === first) {
                    last.focus(); event.preventDefault();
                } else if (!event.shiftKey && document.activeElement === last) {
                    first.focus(); event.preventDefault();
                }
            }
        });
        dialog.addEventListener("close", () => dialog.remove());

        host.append(dialog);
        dialog.showModal();
        cancel.focus({ preventScroll: true });
        return dialog;
    }

    // ── Collection card ──────────────────────────────────────────────────────
    // Owned items → normal card; missing/downloading → muted poster + request badge.
    function collectionCard(item) {
        const owned = item.owned;
        const state = item.state; // "available" | "downloading" | "missing"

        const b = button("", null);
        b.className = "movie-card movie-collection-card";
        b.dataset.tmdbId = String(item.tmdb_id);
        b.dataset.collectionState = state;
        b.setAttribute("aria-label", owned
            ? t("{0}, in your library", item.title)
            : t("{0}, not on the server", item.title));

        // Artwork: poster image with per-title colour-and-initial fallback (never a shared stock image)
        const artwork = el("span");
        artwork.className = "movie-art";
        artwork.setAttribute("aria-hidden", "true");
        artwork.style.setProperty("--art-hue", titleHue(item.title));
        artwork.dataset.initial = [...item.title.trim()][0]?.toUpperCase() ?? "";

        const img = el("img");
        img.alt = "";
        img.loading = "lazy";
        img.decoding = "async";
        img.referrerPolicy = "no-referrer";
        if (item.poster) chainImages(img, [item.poster]);
        artwork.append(img);

        if (owned) {
            const check = el("span");
            check.className = "movie-card-find movie-card-owned";
            check.append(icon("m5 12 4 4L19 6"));
            artwork.append(check);
        } else {
            const badge = el("span", state === "downloading" ? t("Requested") : t("Not on the server"));
            badge.className = "movie-collection-request-badge";
            artwork.append(badge);
        }

        const caption = el("span");
        caption.className = "movie-caption";
        const nameEl = el("span", item.title);
        nameEl.className = "movie-card-name";
        caption.append(nameEl);
        if (item.year) caption.append(el("small", String(item.year)));
        b.append(artwork, caption);

        b.addEventListener("click", () => {
            if (owned) {
                // Open title page via the existing openSeries path
                const synthetic = {
                    Name: item.title,
                    Id: "tmdb-" + item.tmdb_id,
                    Type: item.kind === "tv" ? "Series" : "Movie",
                    ProductionYear: item.year || undefined,
                    ProviderIds: { Tmdb: String(item.tmdb_id) },
                    TmdbPoster: item.poster,
                    FamilyHubLookup: true
                };
                ctx.openSeries?.(synthetic, b);
            } else if (b.dataset.collectionState !== "downloading") {
                buildRequestSheet(item, b);
            }
        });

        return b;
    }

    // ── Sort switch ──────────────────────────────────────────────────────────
    function buildSortSwitch(group, initialOrder, onChange) {
        const wrap = el("div");
        wrap.className = "movie-collection-sort";
        const releaseBtn = button(t("Release order"), () => onChange("release"));
        const storyBtn = button(t("Story order"), () => onChange("story"));
        releaseBtn.className = "movie-collection-sort-btn";
        storyBtn.className = "movie-collection-sort-btn";
        function sync(order) {
            releaseBtn.setAttribute("aria-pressed", String(order === "release"));
            storyBtn.setAttribute("aria-pressed", String(order === "story"));
        }
        sync(initialOrder);
        wrap.append(releaseBtn, storyBtn);
        return { wrap, sync };
    }

    function sortItems(items, order) {
        const copy = [...items];
        if (order === "story") {
            copy.sort((a, b) =>
                (a.collection_order ?? 0) - (b.collection_order ?? 0) ||
                (a.year ?? 0) - (b.year ?? 0));
        } else {
            copy.sort((a, b) =>
                (a.year ?? 0) - (b.year ?? 0) ||
                (a.collection_order ?? 0) - (b.collection_order ?? 0));
        }
        return copy;
    }

    // ── Build a franchise shelf (one group) ──────────────────────────────────
    function buildGroupShelf(group, order, signal) {
        const section = el("section");
        section.className = "movie-shelf movie-collection-group";
        section.dataset.format = "franchise";

        const header = el("div");
        header.className = "movie-collection-header";

        const heading = el("h2");
        heading.tabIndex = -1;
        heading.textContent = group.name + " ";
        const countChip = el("span", t("{0} of {1} on the server", group.owned_count, group.count));
        countChip.className = "movie-collection-count";
        heading.append(countChip);
        header.append(heading);

        const rows = el("div");
        rows.className = "movie-cards";

        let currentOrder = order;
        const sorted = sortItems(group.items, currentOrder);
        for (const item of sorted) rows.append(collectionCard(item));

        const { lane, update } = ctx.shelfLane(rows, group.name, signal);
        const lanes = el("div");
        lanes.className = "movie-shelf-lanes";
        lanes.append(lane);

        section.append(header, lanes);
        update();

        // Story order switch: show only when at least one item has a collection_order distinct from its release-year rank
        const hasStoryOrder = group.items.some(item => item.collection_order != null && item.collection_order > 0);
        if (hasStoryOrder) {
            const { wrap, sync } = buildSortSwitch(group, currentOrder, newOrder => {
                currentOrder = newOrder;
                sync(newOrder);
                const newSorted = sortItems(group.items, newOrder);
                rows.replaceChildren(...newSorted.map(item => collectionCard(item)));
                update();
            });
            header.append(wrap);
        }

        return { section, update };
    }

    // ── Lazy-load orchestration ──────────────────────────────────────────────
    // Shows the last cached response immediately, then refreshes once quietly.

    const CACHE_KEY = "familyhub:movie-collections:" + (session?.user ?? "preview");
    let collectionSections = [];

    function readCache() {
        try { return JSON.parse(sessionStorage.getItem(CACHE_KEY)); } catch { return null; }
    }
    function writeCache(data) {
        try { sessionStorage.setItem(CACHE_KEY, JSON.stringify(data)); } catch {}
    }

    // Container for all franchise shelves, appended after the existing genre outage / empty section
    const container = el("div");
    container.className = "movie-collections-area";
    container.hidden = true;

    const outage = createServiceStatus({
        detail: t("Reconnect to load franchise groups."),
        label: t("Retry franchise groups"),
        retry: () => { void loadCollections(false); },
        focus: () => ctx.browse,
        automatic: true
    });

    function clearShelves() {
        for (const { section } of collectionSections) section.remove();
        collectionSections = [];
    }

    function renderCollections(data) {
        // Client-side guard: groups need at least 2 items (server already enforces this)
        const groups = (data.collections ?? []).filter(g => Array.isArray(g.items) && g.items.length >= 2);
        clearShelves();
        const order = data.order ?? "release";
        for (const group of groups) {
            const { section, update } = buildGroupShelf(group, order, life.signal);
            container.append(section);
            collectionSections.push({ section, update });
        }
        container.hidden = groups.length === 0;
        // Reflow arrows after render, so overflow detection sees the final widths.
        requestAnimationFrame(() => {
            for (const { update } of collectionSections) update();
        });
    }

    async function loadCollections(quiet) {
        if (!ctx.active || preview) return;
        try {
            const data = await fetchCollections(timeoutSignal(12000));
            if (!ctx.active) return;
            writeCache(data);
            renderCollections(data);
            outage.clear();
        } catch {
            if (!ctx.active) return;
            if (!quiet) outage.show();
        }
    }

    // Public entry called from movie-home.js after first shelves paint
    async function loadLazy() {
        if (preview) return;
        const cached = readCache();
        if (cached) {
            renderCollections(cached);
            void loadCollections(true); // quiet background refresh
        } else {
            await loadCollections(false);
        }
    }

    return Object.assign(ctx, {
        collectionContainer: container,
        collectionOutage: outage.card,
        loadMovieCollections: loadLazy
    });
}
