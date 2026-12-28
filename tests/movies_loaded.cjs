// How much of the film has loaded (28 Dec 2026): the part on the seek bar and its length in time, on phones, computers and a
// phone on its side. SHOTS=<folder> saves pictures;
const assert = require("node:assert/strict");
const path = require("node:path");
const { chromium, webkit, devices } = require(process.env.PLAYWRIGHT_MODULE || require.resolve("playwright", {paths: [__dirname, path.resolve(__dirname, "../../agent-dock")]}));
const { moviePage } = require("./movies_fixture.cjs");
const profiles = [
    [chromium, "windows-1280", {viewport: {width: 1280, height: 720}}], [chromium, "windows-2000", {viewport: {width: 2000, height: 1000}}],
    [webkit, "mac-1280", {viewport: {width: 1280, height: 800}}], [chromium, "android-360", {...devices["Pixel 7"], viewport: {width: 360, height: 740}}],
    [webkit, "iphone-13", devices["iPhone 13"]], [chromium, "android-side", {...devices["Pixel 7"], viewport: {width: 750, height: 342}}]
];

async function check([engine, name, {defaultBrowserType, ...options}]) {
    const browser = await engine.launch({headless: true});
    try {
        const page = await browser.newPage(options);
        await moviePage(page);
        await page.evaluate(async () => {
            const { buildPlayerUi } = await import("/movie-player-ui.js");
            const surface = document.createElement("section"), media = document.createElement("video"), film = {at: 600, parts: [[540, 725.6]]};
            surface.className = "movie-player movie-expanded";
            Object.defineProperties(media, {
                paused: {get: () => true}, duration: {value: 5400}, currentTime: {get: () => film.at, set: at => { film.at = at; }},
                buffered: {get: () => ({length: film.parts.length, start: index => film.parts[index][0], end: index => film.parts[index][1]})}
            });
            const pick = () => { const label = document.createElement("label"), select = document.createElement("select"); label.append(select); return select; };
            const ui = buildPlayerUi({media, surface, back: document.createElement("button"), signal: new AbortController().signal, title: "The movie",
                notice: document.createElement("p"), audioPick: pick(), subtitlePick: pick(), chapterMarks: true, fullscreenEnabled: true, isFullscreen: () => false, setFullscreen: async () => true});
            window.film = (at, parts) => { Object.assign(film, {at, parts}); media.dispatchEvent(new Event("progress")); };
            window.chapters = () => ui.setSeekImages([{name: "Opening", time: 0}, {name: "Arrival", time: 2700}], null);
            surface.append(media, ui.root);
            document.querySelector("main").append(surface);
            window.film(600, film.parts);
        });
        const read = () => page.evaluate(() => {
            const box = node => { const {left, right, top, bottom} = node.getBoundingClientRect(); return {left, right, top, bottom}; };
            const text = document.querySelector(".movie-ui-loaded"), seek = document.querySelector(".movie-seek");
            return {text: text.textContent, label: box(text), bar: box(seek), wrap: box(seek.parentElement), pct: seek.style.getPropertyValue("--pct"), loaded: seek.style.getPropertyValue("--loaded"),
                buttons: [...document.querySelectorAll(".movie-ui-transport button, .movie-ui-elapsed, .movie-ui-remaining")].filter(node => node.offsetParent).map(box), wide: document.documentElement.scrollWidth - document.documentElement.clientWidth};
        });
        const clear = (state, when) => {
            assert.ok(state.label.left >= state.wrap.left - 1 && state.label.right <= state.wrap.right + 1, `${name} ${when}: the text stays under the bar ${JSON.stringify(state)}`);
            assert.ok(state.buttons.every(other => other.right <= state.label.left || other.left >= state.label.right || other.bottom <= state.label.top + 1 || other.top >= state.label.bottom - 1), `${name} ${when}: the text touches nothing ${JSON.stringify(state)}`);
            assert.ok(state.label.top >= (state.bar.top + state.bar.bottom) / 2 + 3, `${name} ${when}: the text is below the line ${JSON.stringify(state)}`);
            assert.ok(state.wide <= 0, `${name} no sideways scroll`);
        };
        await page.waitForFunction(() => {
            const seek = document.querySelector(".movie-seek");
            return seek.getBoundingClientRect().height >= 44 && getComputedStyle(seek).backgroundColor === "rgba(0, 0, 0, 0)" && getComputedStyle(document.querySelector(".movie-ui-loaded")).position === "absolute";
        });
        let state = await read();
        assert.deepEqual([state.text, state.pct, state.loaded], ["2:05 loaded", "11.11%", "13.44%"], name);
        if (process.env.SHOTS) await page.screenshot({path: path.join(process.env.SHOTS, name + "-loaded.png")});
        clear(state, "early");
        await page.evaluate(() => window.film(3000, [[0, 400], [2990, 3900]]));
        await page.evaluate(() => window.chapters());
        state = await read();
        assert.deepEqual([state.text, state.loaded], ["15:00 loaded", "72.22%"], name + " only the part the film is in counts");
        assert.equal(await page.locator(".movie-chapter-track").evaluate(node => node.style.getPropertyValue("--loaded")), "72.22%");
        if (process.env.SHOTS) await page.screenshot({path: path.join(process.env.SHOTS, name + "-chapters.png")});
        await page.evaluate(() => window.film(5200, [[5100, 5260]]));
        state = await read();
        assert.equal(state.text, "1:00 loaded");
        clear(state, "at the end");
        await page.evaluate(() => window.film(5200, [[5100, 5400]]));
        assert.equal((await read()).text, "", name + " all the rest is here");
        await page.evaluate(() => window.film(1000, []));
        state = await read();
        assert.deepEqual([state.text, state.loaded], ["0:00 loaded", state.pct], name + " nothing loaded");
        if (engine === chromium && options.hasTouch) {
            // The iPhone's home line: the bar reaches the edge of the screen and keeps clear of the line once, not twice.
            const strip = options.viewport.height < 460 ? 21 : 34;
            const cdp = await page.context().newCDPSession(page);
            await cdp.send("Emulation.setSafeAreaInsetsOverride", {insets: {bottom: strip}});
            await page.evaluate(() => window.film(600, [[540, 725.6]]));
            await page.waitForTimeout(300);
            const gap = await page.evaluate(() => ({bar: innerHeight - document.querySelector(".movie-ui-bottom").getBoundingClientRect().bottom,
                buttons: innerHeight - document.querySelector(".movie-ui-play").getBoundingClientRect().bottom}));
            if (process.env.SHOTS) await page.screenshot({path: path.join(process.env.SHOTS, name + "-home-line.png")});
            assert.ok(Math.abs(gap.bar) < 1 && gap.buttons >= strip - 1 && gap.buttons <= strip + 6, `${name} home line ${JSON.stringify(gap)}`);
        }
        console.log("ok", name);
    } finally { await browser.close(); }
}

Promise.all(profiles.filter(([, name]) => !process.env.PROFILE || name.startsWith(process.env.PROFILE)).map(check)).catch(error => { console.error(error.message); process.exit(1); });
