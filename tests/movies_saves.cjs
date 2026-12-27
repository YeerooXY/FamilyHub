// Films saved on this device: the button, the sheet, the progress row, playing from the device and the list without a server.
const assert = require("node:assert/strict");
const {execFileSync} = require("node:child_process");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const {movieDetailFixture, moviePage, stubMovieHls, chromium, webkit, devices} = require("./movies_fixture.cjs");

const output = path.resolve(process.argv[2] || path.join(__dirname, "../.local/movie-saves"));
os.setPriority(os.constants.priority.PRIORITY_BELOW_NORMAL);
fs.mkdirSync(output, {recursive: true});
const profiles = [
    [chromium, "windows-1280", {viewport: {width: 1280, height: 720}}],
    [chromium, "windows-2000", {viewport: {width: 2000, height: 1000}}, "hu"],
    [chromium, "android-360", {...devices["Pixel 7"], viewport: {width: 360, height: 800}}, "hu"],
    [chromium, "android-pixel7", devices["Pixel 7"]],
    [chromium, "android-side", {...devices["Pixel 7"], viewport: {width: 800, height: 360}}],
    [webkit, "mac-1280", {viewport: {width: 1280, height: 850}}],
    [webkit, "iphone13", devices["iPhone 13"]],
    [webkit, "iphone13-side", {...devices["iPhone 13 landscape"]}, "hu"]
];
const film = extra => ({key: "a".repeat(32), itemId: "film-a", tmdb: "101", kind: "Movie", title: "First Orbit", state: "saving", error: "",
    bytes: 2.1e9, expected: 6.6e9, seconds: 6600, saved: 2100, left: 720, position: 0, positionPending: false, deleteAfter: true, sound: "en",
    subtitles: [{language: "hu", label: "Magyar", file: "subtitle-3.vtt"}], ...extra});

// The app's side: it keeps the state and reports each change, as MoviesView does.
function bridge({phone}) {
    globalThis.MediaSource ??= class {};
    window.saves = {device: phone ? "phone" : "device", stayOpen: false, free: 41e9, speed: 5, connection: "wifi", mobileData: false, films: []};
    window.saveCalls = [];
    window.answerSaves = async (method, ...args) => {
        window.saveCalls.push([method, ...args]);
        if (method === "MovieSaved") return structuredClone(window.saves);
        if (method === "MovieSave") {
            await window.setFilm(window.newFilm(args[0]), false);
            return "a".repeat(32);
        }
        if (method === "MovieSaveChange") {
            const change = {pause: {state: "paused", left: null}, resume: {state: "saving", left: 700}, "delete-after": {deleteAfter: true}, keep: {deleteAfter: false}}[args[1]];
            if (args[1] === "mobile") { window.saves.mobileData = true; await window.setFilm({state: "saving"}); }
            else await window.setFilm(args[1] === "delete" ? null : change);
        }
        if (method === "MovieSavedPosition") return Boolean(args[2] && window.watched);
        return null;
    };
    window.setFilm = async (change, tell = true) => {
        window.saves.films = change ? [{...window.saves.films[0], ...change}] : [];
        if (tell) window.savesChanged(structuredClone(window.saves));
    };
    let open;
    Object.defineProperty(window, "openMovieFixture", {configurable: true, set(value) { open = value; }, get() {
        return (openMovies, host, session, app, viewer) => open(openMovies, host, session, {invokeMethodAsync: (method, ...args) =>
            /^MovieSave/.test(method) ? window.answerSaves(method, ...args) : app.invokeMethodAsync(method, ...args)}, viewer);
    }});
}

async function check(browser, name, {defaultBrowserType, ...options}, language = "en") {
    const strings = language === "hu" ? JSON.parse(fs.readFileSync(path.join(__dirname, "../clients/FamilyHub.App/wwwroot/strings.hu.json"), "utf8")) : {};
    const t = (key, ...args) => (strings[key] ?? key).replace(/\{(\d)\}/g, (_, i) => args[i]);
    const context = await browser.newContext({...options, reducedMotion: "reduce"});
    const page = await context.newPage(), errors = [], phone = Boolean(options.isMobile);
    page.setDefaultTimeout(9000);
    page.on("pageerror", error => errors.push(error.message));
    const shot = label => page.screenshot({path: path.join(output, `${name}-${label}.png`)});
    const focusName = () => page.evaluate(() => document.activeElement === document.body ? "BODY"
        : document.activeElement.getAttribute("aria-label") || document.activeElement.textContent.trim());
    const fits = async label => assert.deepEqual(await page.evaluate(() => {
        const wide = document.documentElement.scrollWidth > document.documentElement.clientWidth;
        const cut = [...document.querySelectorAll(".movie-save-row *, .movie-save-dialog *, .movie-saved-list *")].filter(node =>
            node.getClientRects().length && !node.closest(".movie-visually-hidden") && !node.closest("svg") &&
            (node.scrollWidth > node.clientWidth + 1 && getComputedStyle(node).display !== "inline" || node.getBoundingClientRect().right > innerWidth + 1))
            .map(node => node.outerHTML.slice(0, 120));
        const small = [...document.querySelectorAll(":is(.movie-save-row, .movie-save-dialog) button")].filter(node => node.getClientRects().length)
            .filter(node => Math.min(node.offsetWidth, node.offsetHeight) < 44).map(node => node.outerHTML.slice(0, 120));
        const squeezed = [...document.querySelectorAll(".movie-save-line > div:first-child")].filter(node => node.getClientRects().length && node.offsetWidth < 180)
            .map(node => node.offsetWidth);
        const save = document.querySelector(".movie-save-main"), box = save?.getBoundingClientRect();
        const covered = Boolean(box) && !save.contains(document.elementFromPoint(box.x + box.width / 2, box.bottom - 6));
        const form = save?.closest("form"), sheet = form?.closest("dialog"), style = sheet && getComputedStyle(sheet);
        const gap = form ? Math.round(sheet.clientWidth - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight) - form.offsetWidth) : 0;
        return {wide, cut, small, squeezed, covered, gap};
    }), {wide: false, cut: [], small: [], squeezed: [], covered: false, gap: 0}, `${name} ${label}`);
    try {
        await stubMovieHls(page, {metadata: true});
        await page.addInitScript(bridge, {phone});
        await page.addInitScript(film => { window.newFilm = request => ({...film, state: request.itemId ? "queued" : "server", bytes: 0, saved: 0,
            expected: request.bytes, deleteAfter: request.deleteAfterWatching}); }, film());
        await page.addInitScript(() => {
            const media = HTMLMediaElement.prototype;
            media.play = function () { setTimeout(() => this.dispatchEvent(new Event("playing")), 0); return Promise.resolve(); };
            Object.defineProperty(media, "currentTime", {get() { return this.fixtureTime ?? 0; }, set(time) { this.fixtureTime = time; }});
        });
        await movieDetailFixture(page);
        await page.evaluate(async () => { window.savesChanged = (await import("/movies.js")).savesChanged; });
        if (language === "hu") { await page.evaluate(async () => (await import("/strings.js")).setLanguage("hu")); await page.evaluate(() => window.openDetailFixture("auto")); }
        const card = page.locator('.movie-library .movie-card[data-item-id="film-a"]').first();
        await card.press("Enter");
        const detail = page.locator(".movie-film-detail:not([hidden])");
        const save = detail.locator(".movie-save-button"), dialog = page.locator(".movie-save-dialog"), row = detail.locator(".movie-save-row");
        await save.waitFor();
        assert.equal(await save.getAttribute("aria-label"), t(phone ? "Save to this phone" : "Save to this device"));

        // The sheet: size, time, free space; Escape, outside press and swipe close it and give the focus back.
        await save.press("Enter");
        await dialog.waitFor();
        const text = (await dialog.innerText()).replace(/\s+/g, " ");
        for (const part of ["1080p", t("{0} GB", language === "hu" ? "6,6" : "6.6"), t("About {0}", t("{0} minutes", 22)), t("{0} GB free", 41)])
            assert.ok(text.includes(part), `${name}: "${part}" in "${text}"`);
        assert.equal(await focusName(), t("Save"));
        await fits("sheet");
        await shot("sheet");
        await page.keyboard.press("Escape");
        await dialog.waitFor({state: "detached"});
        assert.equal(await focusName(), await save.getAttribute("aria-label"));
        await save.press("Space");
        await dialog.waitFor();
        await page.evaluate(() => {
            const dialog = document.querySelector(".movie-save-dialog"), target = dialog.querySelector(".movie-save-choice");
            const send = (type, clientY) => target.dispatchEvent(new PointerEvent(type, {bubbles: true, pointerType: "touch", clientX: 50, clientY}));
            send("pointerdown", 100); send("pointermove", 220); send("pointerup", 220);
        });
        await dialog.waitFor({state: "detached"});

        // Too little space blocks saving and says why. Mobile data waits for Wi-Fi and says so.
        await page.evaluate(() => { window.saves.free = 3e9; window.saves.connection = "cellular"; return window.setFilm(null); });
        await save.press("Enter");
        await dialog.getByText(t("Not enough space. {0} GB is free.", language === "hu" ? "3,0" : "3.0")).waitFor();
        await dialog.getByText(t("Starts on Wi-Fi")).waitFor();
        await dialog.locator(".movie-save-main").press("Enter");
        assert.equal(await dialog.count(), 1);
        assert.equal(await page.evaluate(() => window.saveCalls.some(call => call[0] === "MovieSave")), false);
        await fits("no space");
        await page.keyboard.press("Escape");
        await page.evaluate(() => { window.saves.free = 41e9; window.saves.connection = "wifi"; return window.setFilm(null); });

        // Saving, with the switch off, moves the focus to the row that replaces the button.
        await save.press("Enter");
        await dialog.locator("input").press("Space");
        // Enter held down saves once and never reaches Cancel.
        await dialog.locator(".movie-save-main").focus();
        for (let i = 0; i < 6; i++) await page.keyboard.down("Enter");
        await page.keyboard.up("Enter");
        await row.waitFor();
        const requests = await page.evaluate(() => window.saveCalls.filter(call => call[0] === "MovieSave"));
        assert.equal(requests.length, 1);
        const {bytes, ...asked} = requests[0][1];
        assert.deepEqual(asked, {itemId: "film-a", tmdb: "101", kind: "Movie", title: "First Orbit", year: 2026, audio: "default", seconds: 6600, deleteAfterWatching: false});
        assert.equal(bytes, 6.6e9);
        assert.equal(await save.isVisible(), false);
        assert.equal(await focusName(), t("Getting ready"));
        assert.equal(await page.evaluate(() => window.saveCalls.filter(call => call[0] === "MovieSaveChange").length), 0);
        await page.keyboard.press("Tab");
        assert.equal(await focusName(), t("Cancel"));
        await page.evaluate(change => window.setFilm(change), {state: "checking"});
        await row.getByText(t("Checking the film for viruses")).first().waitFor();

        await page.evaluate(change => window.setFilm(change), film());
        assert.equal(await focusName(), t("Saving"), `${name}: focus after Cancel went away`);
        await row.getByRole("button", {name: t("Pause saving")}).focus();
        await row.getByText(language === "hu" ? "2,1 / 6,6 GB" : "2.1 of 6.6 GB").waitFor();
        await fits("saving");
        await shot("saving");
        for (const [key, label] of [["Enter", "Resume saving"], ["Space", "Pause saving"]]) {
            await page.keyboard.press(key);
            await row.getByRole("button", {name: t(label), exact: true}).waitFor();
            assert.equal(await focusName(), t(label));
        }

        // Leaving Wi-Fi: the row says so and offers mobile data.
        await page.evaluate(() => { window.saves.connection = "cellular"; return window.setFilm({state: "wifi", left: null}); });
        await fits("wifi");
        await shot("wifi");
        assert.notEqual(await focusName(), "BODY");
        await row.getByRole("button", {name: t("Use mobile data")}).press("Enter");
        assert.deepEqual(await page.evaluate(() => window.saveCalls.filter(call => call[1]?.length === 32 && call[2] === "mobile").length), 1);
        assert.notEqual(await focusName(), "BODY");
        await page.evaluate(change => window.setFilm(change), {state: "failed", error: "The virus check found a problem in this copy, so it was not saved. Tell the server admin."});
        await row.getByText(t("The virus check found a problem in this copy, so it was not saved. Tell the server admin.")).first().waitFor();
        await fits("failed");
        await shot("failed");

        // Ready: Play uses the saved film, and closing the player reports the position.
        await page.evaluate(change => window.setFilm(change), {state: "ready", bytes: 6.4e9, saved: 6600});
        await row.getByText(t(phone ? "On this phone" : "On this device")).first().waitFor();
        await fits("ready");
        await shot("ready");
        const play = detail.locator(".movie-title-actions > button").first();
        await play.press("Enter");
        const video = page.locator(".movie-saved-player video.movie-video");
        await video.waitFor({state: "attached"});
        await page.waitForFunction(() => document.querySelector(".movie-saved-player video")?.fixtureManifest);
        assert.match(await video.evaluate(node => node.fixtureManifest), /\/fh-film\/a{32}\/index\.m3u8$/);
        await page.waitForFunction(() => window.saveCalls.length && document.activeElement.closest(".movie-saved-player"));
        await shot("player");
        await page.waitForTimeout(100);
        await video.evaluate(node => { node.fixtureTime = 1234; });
        assert.equal(await page.evaluate(() => window.movies.stepBack()), true);
        await page.locator(".movie-saved-player").waitFor({state: "detached"});
        assert.deepEqual(await page.evaluate(() => window.saveCalls.filter(call => call[0] === "MovieSavedPosition").at(-1)),
            ["MovieSavedPosition", "a".repeat(32), 1234, true]);
        assert.notEqual(await focusName(), "BODY");

        await row.getByRole("button", {name: t("Delete"), exact: true}).press("Enter");
        await save.waitFor();
        assert.equal(await focusName(), await save.getAttribute("aria-label"));

        // Without a server: the list of saved films plays them and keeps the focus when one is deleted.
        await page.evaluate(async films => {
            await window.movies.close();
            const host = document.querySelector(".movie-library");
            window.saves.films = films;
            const {openSavedFilms} = await import("/movies.js");
            window.offline = openSavedFilms(host, {invokeMethodAsync: async (method, ...args) => {
                if (method !== "MovieSaveChange") return window.answerSaves(method, ...args);
                window.saves.films = window.saves.films.filter(film => film.key !== args[0]);
                window.savesChanged(structuredClone(window.saves));
            }}, {server: "https://jellyfin.test", profile: "fixture"}, structuredClone(window.saves));
        }, [film({state: "ready", bytes: 6.4e9}), film({key: "b".repeat(32), itemId: "film-b", tmdb: "102", state: "wifi", left: null,
            title: "The Extraordinarily Long Journey of the Second Orbit"})]);
        const list = page.locator(".movie-saved-list");
        await fits("list");
        await shot("list");
        const button = label => list.getByRole("button", {name: `${t(label)}: First Orbit`, exact: true});
        await button("Play").press("Enter");
        await page.waitForFunction(() => document.querySelector(".movie-saved-player video")?.fixtureManifest);
        assert.equal(await page.evaluate(() => window.offline.isPlaying()), true);
        await page.evaluate(() => window.offline.stepBack());
        assert.equal(await focusName(), t("Play") + ": First Orbit");
        await page.evaluate(() => window.savesChanged(structuredClone(window.saves)));
        assert.equal(await focusName(), t("Play") + ": First Orbit", `${name}: news keeps the focus in the list`);
        await button("Delete").press("Enter");
        await page.waitForFunction(() => document.querySelectorAll(".movie-save-row").length === 1);
        assert.notEqual(await focusName(), "BODY");
        assert.deepEqual(errors, []);
        console.log("PASS", name, language);
    } catch (error) {
        await shot("error").catch(() => {});
        error.message = `${name}: ${error.message}`;
        throw error;
    } finally { await context.close(); }
}

// Real video pieces in installed Chrome, because the test browser has no H.264.
async function realPlayback() {
    const folder = fs.mkdtempSync(path.join(os.tmpdir(), "fh-film-"));
    let browser;
    try {
        execFileSync("ffmpeg", ["-v", "error", "-f", "lavfi", "-i", "testsrc=d=30:s=640x360:r=24", "-f", "lavfi", "-i", "sine=d=30", "-c:v", "libx264", "-preset", "ultrafast",
            "-g", "72", "-pix_fmt", "yuv420p", "-c:a", "aac", "-f", "hls", "-hls_time", "3", "-hls_list_size", "0", "-hls_segment_filename", path.join(folder, "%05d.ts"), path.join(folder, "index.m3u8")]);
        fs.writeFileSync(path.join(folder, "subtitle-3.vtt"), "WEBVTT\n\n00:00.000 --> 00:29.000\nSzia\n");
        browser = await chromium.launch({channel: "chrome", headless: true, args: ["--autoplay-policy=no-user-gesture-required"]});
        const page = await browser.newPage();
        await moviePage(page);
        await page.route("**/fh-film/**", route => {
            const name = path.basename(new URL(route.request().url()).pathname);
            return route.fulfill({path: path.join(folder, name), contentType: name.endsWith(".ts") ? "video/mp2t" : name.endsWith(".vtt") ? "text/vtt" : "application/vnd.apple.mpegurl"});
        });
        await page.evaluate(async film => {
            const {openSavedFilms, saveMoviePreferences} = await import("/movies.js");
            const viewer = {server: "https://jellyfin.test", profile: "fixture"};
            saveMoviePreferences(viewer, {subtitles: "hu"});
            window.calls = [];
            window.offline = openSavedFilms(document.querySelector(".movie-library"), {invokeMethodAsync: async (...call) => { window.calls.push(call); return false; }},
                viewer, {device: "device", films: [film]});
        }, film({state: "ready", seconds: 30, position: 12}));
        await page.getByRole("button", {name: "Play: First Orbit"}).click();
        await page.waitForFunction(() => document.querySelector("video.movie-video")?.currentTime > 13, null, {timeout: 15000});
        await page.getByText("Szia").first().waitFor();
        await page.evaluate(() => { document.querySelector("video.movie-video").currentTime = 26; });
        await page.waitForFunction(() => window.calls.some(call => call[0] === "MovieSavedPosition" && call[3] === true), null, {timeout: 15000});
        const last = await page.evaluate(() => window.calls.filter(call => call[0] === "MovieSavedPosition").at(-1));
        assert.equal(last[2], 30, "A film that ended reports its whole length");
        console.log("PASS real playback in Chrome");
    } finally {
        await browser?.close();
        fs.rmSync(folder, {recursive: true, force: true});
    }
}

(async () => {
    const browsers = new Map(await Promise.all([chromium, webkit].map(async engine => [engine, await engine.launch({headless: true})])));
    const results = await Promise.allSettled([...profiles.map(([engine, ...rest]) => check(browsers.get(engine), ...rest)), realPlayback()]);
    await Promise.all([...browsers.values()].map(browser => browser.close()));
    const failed = results.filter(result => result.status === "rejected");
    for (const {reason} of failed) console.error(reason.stack);
    process.exitCode = failed.length ? 1 : 0;
})();
