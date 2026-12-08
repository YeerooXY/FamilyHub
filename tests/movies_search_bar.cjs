// Movies Home keeps its black search field in the app's top bar, centred and always visible
// (docs/design/1-6-0-movies-spec.md, "Search (Home only)"). The fixture loads hub.css and the
// Movies workspace like the app host, so a shell rule that hides the header's centre column fails here.
const assert = require("node:assert/strict");
const {mkdirSync} = require("node:fs");
const path = require("node:path");
const {constants, setPriority} = require("node:os");
const {chromium, webkit, devices} = require(require.resolve("playwright", {
    paths: [process.cwd(), path.resolve(__dirname, "../../agent-dock")]
}));
const {movieHomeFixture} = require("./movies_fixture.cjs");

setPriority(constants.priority.PRIORITY_BELOW_NORMAL);

const profiles = [
    [chromium, "windows-1280", {viewport: {width: 1280, height: 850}}],
    [chromium, "windows-1920", {viewport: {width: 1920, height: 1000}}],
    [chromium, "windows-2000", {viewport: {width: 2000, height: 1000}}],
    [chromium, "android-pixel7", devices["Pixel 7"]],
    [webkit, "mac-1280", {viewport: {width: 1280, height: 850}}],
    [webkit, "iphone13", devices["iPhone 13"]]
];
const shots = path.join(__dirname, "../docs/verification/movie-search-2026-12-05");
const matches = [{id: 42, title: "Moon Signal", kind: "movie", year: 2022, poster: "/movie-art/movie.jpg", runtime: 98},
    {id: 43, title: "Moon Signal", kind: "tv", year: 2020},
    {id: 44, title: "Midnight Meridian (Demo)", kind: "movie", year: 2001}];

async function capture(page, name, screen) {
    assert.ok(await page.evaluate(() => [document.documentElement, document.querySelector(".workspace > main")]
        .every(node => node.scrollWidth <= node.clientWidth)), `${name}: no horizontal overflow on ${screen}`);
    if (["windows-1280", "mac-1280", "android-pixel7", "iphone13"].includes(name))
        await page.screenshot({path: path.join(shots, `${name}-${screen}.png`), fullPage: true});
}

async function geometry(page) {
    return page.evaluate(() => {
        const header = document.querySelector(".app-header"), field = header?.querySelector(".header-search .movie-search");
        if (!field) return null;
        const box = node => node.getBoundingClientRect();
        const h = box(header), f = box(field), input = field.querySelector("input");
        return {
            headerCentre: h.left + h.width / 2, fieldCentre: f.left + f.width / 2,
            inHeader: f.top >= h.top - 1 && f.bottom <= h.bottom + 1, width: f.width, height: f.height,
            visible: field.checkVisibility() && input.checkVisibility(),
            background: getComputedStyle(field).backgroundColor,
            title: [...document.querySelectorAll("h1")].some(node => node.checkVisibility() && /Movies & TV/.test(node.textContent))
        };
    });
}

async function check(browser, name, {defaultBrowserType, ...options}) {
    const page = await browser.newPage({...options, reducedMotion: "reduce"});
    page.setDefaultTimeout(8000);
    try {
        await movieHomeFixture(page, {matches, playableFirstFilm: true, movieReplies: {
            MovieTitleDetails: {title: "Moon Signal", overview: "A radio operator traces a signal to the moon."},
            MovieRatings: {ratings: [{source: "imdb", name: "IMDb", value: "7.8"}]},
            MovieTrailer: {youtube: null}, MovieRelated: {matches: []}, MovieReleasePrefetch: {prefetched: true},
            MovieReleaseSearch: {results: [{title: "Moon.Signal.2022.1080p.WEB-DL", seeders: 20}]}
        }});
        // The app shell gives the workspace the window's height below the top bar; the bare fixture page does not.
        await page.addStyleTag({content: ".workspace{height:calc(100dvh - 57px)}"});
        const at = await geometry(page);
        assert.ok(at, `${name}: search field is in the top bar`);
        assert.equal(at.visible, true, `${name}: search field visible`);
        assert.equal(at.inHeader, true, `${name}: search field inside the top bar`);
        assert.ok(at.width >= 150 && at.height >= 36, `${name}: search field size ${at.width}x${at.height}`);
        assert.equal(at.background, "rgb(42, 42, 42)", `${name}: shared raised search field (--fh-raised-2)`);
        assert.equal(at.title, false, `${name}: no Movies & TV title text`);
        const phone = (options.viewport?.width ?? 1280) <= 720;
        // Phones keep the launcher and avatar columns, so the field is centred in its own column.
        const centre = phone ? await page.evaluate(() => {
            const column = document.querySelector(".app-header .header-search").getBoundingClientRect();
            return column.left + column.width / 2;
        }) : at.headerCentre;
        assert.ok(Math.abs(at.fieldCentre - centre) <= 8, `${name}: field centre ${at.fieldCentre} vs ${centre}`);

        const query = page.locator(".app-header .movie-search input");
        await query.fill("Moon Signal");
        const titles = page.locator("[data-movie-matches]");
        const card = titles.getByRole("button", {name: /Moon Signal.*2022/});
        const releases = page.getByRole("list", {name: "Release results"});
        const focused = locator => locator.evaluate(node => node === document.activeElement);
        const back = page.getByRole("button", {name: "Back to titles"});
        await card.waitFor();
        await page.locator(".movie-search-progress.is-checking").waitFor({state: "hidden"});
        assert.equal(await releases.count(), 0);
        assert.deepEqual(await page.evaluate(() => window.movieCalls.filter(([method]) =>
            ["MovieReleaseSearch", "MovieFind", "MovieVideaSearch", "MovieRequestSearch", "MovieReleasePrefetch"].includes(method))), []);
        assert.equal(await titles.evaluate(node => node === node.parentElement.firstElementChild), true);
        await capture(page, name, "search");
        if (options.hasTouch) await card.tap();
        else await card.press("Enter");
        const film = page.getByRole("region", {name: "Moon Signal", exact: true});
        await film.getByRole("img", {name: "IMDb 7.8"}).waitFor();
        await film.getByText("A radio operator traces a signal to the moon.").waitFor();
        assert.deepEqual(await page.evaluate(() => window.movieCalls.filter(([method, ...args]) =>
            ["MovieTitleDetails", "MovieRatings"].includes(method) && args.at(-1) === "42")),
            [["MovieTitleDetails", "movie", "42"], ["MovieRatings", "movie", "", "42"]]);
        assert.equal(await focused(film.getByRole("heading", {name: "Moon Signal", exact: true})), true);
        assert.equal(await query.isVisible(), false);
        // The title page warms the release search and offers Find; the releases open on their own page.
        const findFilm = film.getByRole("button", {name: "Find Moon Signal", exact: true});
        await findFilm.waitFor();
        await page.waitForFunction(() => window.movieCalls.some(([method]) => method === "MovieReleasePrefetch"));
        assert.equal(await page.getByRole("region", {name: "Download releases"}).count(), 0);
        assert.equal(await releases.count(), 0);
        assert.deepEqual(await page.evaluate(() => window.movieCalls.filter(([method]) =>
            method === "MovieReleasePrefetch" || method === "MovieReleaseSearch")), [
            ["MovieReleasePrefetch", "Moon Signal", "movie", 42]
        ]);
        await capture(page, name, "title");
        if (options.hasTouch) await findFilm.tap(); else await findFilm.press("Enter");
        const firstRelease = releases.getByRole("listitem").first();
        await firstRelease.waitFor();
        assert.equal(await film.count(), 0, `${name}: Find leaves the title page`);
        assert.deepEqual(await page.evaluate(() => window.movieCalls.filter(([method]) => method === "MovieReleaseSearch")),
            [["MovieReleaseSearch", "Moon Signal", "movie", 42]]);
        await capture(page, name, "downloads");
        await query.fill("Moon Signal");
        await card.waitFor();
        const seriesCard = titles.getByRole("button", {name: /Moon Signal.*2020/});
        await seriesCard.press("Space");
        const seriesHeading = page.locator(".movie-show-detail").getByRole("heading", {name: "Moon Signal", exact: true});
        assert.equal(await focused(seriesHeading), true);
        await page.waitForFunction(() => window.movieCalls.some(([method, term, kind, id]) =>
            method === "MovieReleasePrefetch" && term === "Moon Signal" && kind === "tv" && id === 43));
        await page.locator(".movie-show-detail").getByRole("img", {name: "IMDb 7.8"}).waitFor();
        await page.locator(".movie-show-detail").getByRole("button", {name: "Find Moon Signal", exact: true}).waitFor();
        assert.equal(await releases.count(), 0);
        assert.equal(await page.evaluate(() => window.movieCalls.some(([method, kind, imdb, id]) =>
            method === "MovieRatings" && kind === "tv" && imdb === "" && id === "43")), true);
        await back.press("Enter");
        assert.equal(await focused(seriesCard), true);
        await query.fill("");

        // Other Movies screens hide the field.
        await page.locator(".movie-shelf .movie-card").first().press("Enter");
        await back.waitFor();
        assert.equal(await query.isVisible(), false, `${name}: hidden on a title page`);
        await back.press("Enter");
        await page.waitForFunction(() => document.querySelector(".app-header .movie-search input")?.checkVisibility());
        await query.fill("Midnight Meridian (Demo)");
        await titles.getByRole("button", {name: /Moon Signal.*2022/}).waitFor();
        const owned = page.getByRole("button", {name: "Midnight Meridian (Demo)", exact: true});
        await owned.waitFor();
        assert.equal(await titles.getByRole("button", {name: /Midnight Meridian/}).count(), 0);
        await owned.press("Enter");
        await page.getByRole("button", {name: "Play", exact: true}).waitFor();
        assert.equal(await page.getByRole("region", {name: "Download releases"}).count(), 0);
        await back.press("Enter");
        assert.equal(await focused(owned), true);
        console.log(`${name}: centred within ${Math.abs(at.fieldCentre - centre).toFixed(1)} px`);
    } finally { await page.close(); }
}

(async () => {
    mkdirSync(shots, {recursive: true});
    for (const engine of [chromium, webkit]) {
        const browser = await engine.launch({headless: true});
        try {
            for (const [type, name, options] of profiles) if (type === engine) await check(browser, name, options);
        } finally { await browser.close(); }
    }
    const browser = await chromium.launch({headless: true});
    try {
        const page = await browser.newPage();
        await movieHomeFixture(page, {matches, releaseSearch: false});
        await page.getByRole("searchbox").fill("Moon Signal");
        const card = page.getByRole("button", {name: /Moon Signal.*2022/});
        await card.press("Enter");
        assert.deepEqual(await page.evaluate(() => window.movieCalls.filter(([method, kind]) =>
            method === "MovieEvent" && kind.startsWith("releases-"))), [["MovieEvent", "releases-disabled", "", "", null, null]]);
        assert.equal(await page.getByRole("region", {name: "Download releases"}).count(), 0);
        assert.equal(await page.evaluate(() => window.movieCalls.some(([method]) =>
            method === "MovieReleaseSearch" || method === "MovieReleasePrefetch")), false);
    } finally { await browser.close(); }
})().catch(error => { console.error(error); process.exitCode = 1; });
