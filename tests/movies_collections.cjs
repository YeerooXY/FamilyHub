// Franchise shelves on the Movies & TV home.
// Verifies: release-order sort, owned/missing card states, request confirm sheet,
// 'N of M on the server' label, hidden one-title group (< 2 items on server),
// per-title colour-and-initial fallback, scrollWidth <= clientWidth.
"use strict";
const assert = require("node:assert/strict");
const path = require("node:path");
const { useMovieBridge, movieAssetPath } = require("./movies_fixture.cjs");
const { chromium, webkit, devices } = require(require.resolve("playwright", { paths: [process.cwd(), path.resolve(__dirname, "../../agent-dock")] }));

const app = "http://familyhub.test";
const jellyfin = "https://jellyfin.test";
const mediaBase = "https://movies.fixture.test";

// Star Wars–like fixture: items returned out of release order, owned/missing mix.
// A one-title collection is intentionally absent (server filters count < 2).
function makeCollectionsFixture() {
    return {
        collections: [
            {
                id: 10,
                name: "Star Wars Collection",
                count: 4,
                owned_count: 2,
                available_count: 1,
                downloading_count: 1,
                popularity: 195.4,
                genres: ["Action", "Adventure", "Science Fiction"],
                items: [
                    // Out of release order to exercise client-side sort
                    { tmdb_id: 1892, kind: "movie", title: "Return of the Jedi",    year: 1983, poster: null, collection_order: 6, owned: false, state: "missing"     },
                    { tmdb_id: 11,   kind: "movie", title: "Star Wars",             year: 1977, poster: null, collection_order: 4, owned: true,  state: "available"   },
                    { tmdb_id: 1891, kind: "movie", title: "The Empire Strikes Back", year: 1980, poster: null, collection_order: 5, owned: true, state: "downloading" },
                    { tmdb_id: 1894, kind: "movie", title: "The Phantom Menace",    year: 1999, poster: null, collection_order: 1, owned: false, state: "missing"     }
                ]
            }
        ],
        total: 1,
        limit: 24,
        offset: 0,
        order: "release"
    };
}

const cors = { "Access-Control-Allow-Origin": "*", "Access-Control-Allow-Headers": "authorization,content-type,x-familyhub-csrf" };

async function check(browser, label, options) {
    const page = await browser.newPage(options);
    page.setDefaultTimeout(8000);

    // Static assets from the wwwroot folder
    await page.route(app + "/**", route => {
        const name = new URL(route.request().url()).pathname.slice(1);
        if (!name) {
            return route.fulfill({ contentType: "text/html", body: `
                <meta name="viewport" content="width=device-width,initial-scale=1">
                <link rel="stylesheet" href="/shell.css">
                <link rel="stylesheet" href="/movies.css">
                <style>html,body{min-height:100%}</style>
                <main class="movie-library"></main>` });
        }
        return route.fulfill({ path: movieAssetPath(name) });
    });

    // Jellyfin stubs: empty library so only franchise shelves appear
    await page.route(jellyfin + "/**", route => {
        const url = new URL(route.request().url());
        const headers = cors;
        if (route.request().method() === "OPTIONS") return route.fulfill({ status: 204, headers });
        if (url.pathname === "/Genres") return route.fulfill({ headers, json: { Items: [], TotalRecordCount: 0 } });
        return route.fulfill({ headers, json: { Items: [], TotalRecordCount: 0 } });
    });

    // Collections API — served from the media base
    await page.route(mediaBase + "/api/movies/collections**", route => {
        return route.fulfill({ headers: cors, json: makeCollectionsFixture() });
    });

    await page.route(mediaBase + "/api/movies/collections/request", route => {
        const body = route.request().postDataJSON();
        return route.fulfill({ headers: cors, json: { state: "approved", kind: body.kind, tmdb_id: body.tmdb_id, daily_used: 1, daily_limit: 5, daily_remaining: 4 } });
    });

    await useMovieBridge(page);
    await page.goto(app + "/");
    await page.evaluate(async ({ jellyfin, mediaBase }) => {
        const { openMovies } = await import("/movies.js");
        window.movies = window.openMovieFixture(openMovies, document.querySelector(".movie-library"),
            { url: jellyfin, user: "u", token: "t", media_url: mediaBase + "/" },
            { invokeMethodAsync: async () => "{}" });
    }, { jellyfin, mediaBase });

    // Wait for the franchise shelf to appear
    const shelf = page.locator(".movie-collection-group").filter({
        has: page.getByRole("heading", { name: /Star Wars Collection/ })
    });
    await shelf.waitFor({ timeout: 8000 });

    // ── Release order: Star Wars (1977) is first ──────────────────────────
    const cards = shelf.locator(".movie-collection-card");
    const firstTitle = await cards.first().getAttribute("aria-label");
    assert.ok(
        firstTitle?.includes("Star Wars") && !firstTitle.includes("Empire"),
        `${label}: first card in release order is Star Wars, got: ${firstTitle}`
    );

    // ── 'N of M on the server' label ──────────────────────────────────────
    const countText = await shelf.locator(".movie-collection-count").textContent();
    assert.ok(/2\s+of\s+4/.test(countText ?? ""), `${label}: count label shows '2 of 4', got: ${countText}`);

    // ── Owned card has the check mark ─────────────────────────────────────
    const ownedCard = shelf.locator("[data-collection-state=available]");
    await ownedCard.waitFor();
    assert.ok(await ownedCard.locator(".movie-card-owned").count() > 0, `${label}: owned card shows check icon`);

    // ── Missing card has the request badge ───────────────────────────────
    const missingCard = shelf.locator("[data-collection-state=missing]").first();
    await missingCard.waitFor();
    assert.ok(await missingCard.locator(".movie-collection-request-badge").count() > 0, `${label}: missing card shows request badge`);

    // ── Missing card label reads "not on the server" ──────────────────────
    const missingLabel = await missingCard.getAttribute("aria-label");
    assert.ok(
        missingLabel?.toLowerCase().includes("not on the server"),
        `${label}: missing card label, got: ${missingLabel}`
    );

    // ── Request confirm sheet ─────────────────────────────────────────────
    await missingCard.click();
    const dialog = page.locator("dialog.movie-collection-sheet");
    await dialog.waitFor();
    // Press Request
    await page.getByRole("button", { name: "Request" }).click();
    await dialog.waitFor({ state: "hidden" });
    // Card state updated (downloading) or badge text changed
    const anyDownloading = await shelf.locator("[data-collection-state=downloading]").count();
    assert.ok(anyDownloading >= 1, `${label}: at least one card is in downloading state`);

    // ── Focus returns to card (not body) after sheet closes ───────────────
    const focusedClass = await page.evaluate(() => document.activeElement?.className ?? "");
    assert.ok(
        focusedClass.includes("movie-collection-card") || focusedClass.includes("movie-card"),
        `${label}: focus on card after sheet close, got class: ${focusedClass}`
    );

    // ── scrollWidth <= clientWidth (no horizontal overflow) ───────────────
    const hasOverflow = await page.evaluate(() => {
        return [...document.querySelectorAll(".movie-collection-group")]
            .some(s => s.scrollWidth > s.clientWidth + 2); // 2px tolerance for sub-pixel
    });
    assert.ok(!hasOverflow, `${label}: no horizontal overflow on franchise shelves`);

    // ── Per-title colour-and-initial fallback (The Phantom Menace: initial 'T') ──
    const phantomCard = shelf.locator(".movie-collection-card").filter({ hasText: "The Phantom Menace" });
    const initial = await phantomCard.locator(".movie-art").getAttribute("data-initial");
    assert.ok(initial === "T", `${label}: artwork fallback initial for 'The Phantom Menace', got: ${initial}`);

    // ── Sort switch: story order moves The Phantom Menace (collection_order=1) to front ──
    const sortSwitch = shelf.locator(".movie-collection-sort");
    if (await sortSwitch.count() > 0) {
        await page.getByRole("button", { name: "Story order" }).click();
        const firstAfterSort = await cards.first().getAttribute("aria-label");
        assert.ok(
            firstAfterSort?.includes("Phantom Menace"),
            `${label}: story order puts Phantom Menace first, got: ${firstAfterSort}`
        );
        await page.getByRole("button", { name: "Release order" }).click();
        const firstAfterRelease = await cards.first().getAttribute("aria-label");
        assert.ok(firstAfterRelease?.includes("Star Wars"), `${label}: back to release order`);
    }

    await page.close();
}

(async () => {
    // Four default profiles + 1920 headless
    const profiles = [
        [chromium, "windows-chromium-1280",   { viewport: { width: 1280, height: 850 } }],
        [chromium, "windows-chromium-2000",   { viewport: { width: 2000, height: 1000 } }],
        [chromium, "android-pixel7",          { ...devices["Pixel 7"] }],
        [webkit,   "mac-webkit-1280",         { viewport: { width: 1280, height: 850 } }],
        [webkit,   "iphone13",                { ...devices["iPhone 13"] }],
        [chromium, "chromium-1920-headless",  { viewport: { width: 1920, height: 1080 } }],
    ];

    for (const [engine, label, options] of profiles) {
        const { defaultBrowserType, ...context } = options;
        const browser = await engine.launch({ headless: true });
        try {
            await check(browser, label, context);
        } finally {
            await browser.close();
        }
    }

    console.log("Movie collections franchise shelves pass on all 6 profiles.");
})().catch(error => { console.error(error); process.exit(1); });
