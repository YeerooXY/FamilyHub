// Home banner text / shelf edge vs film and series page edges in the real app host.
const path = require("node:path");
const repo = process.argv[2], out = process.argv[3], tag = process.argv[4] || "now";
const {chromium, webkit, devices} = require(require.resolve("playwright", {paths: [path.resolve(repo, "../agent-dock")]}));
const origin = "http://127.0.0.1:38869";
const profiles = [
    ["windows-chromium", chromium, {viewport: {width: 1280, height: 800}}],
    ["wide-chromium", chromium, {viewport: {width: 2560, height: 1400}}],
    ["small-chromium", chromium, {viewport: {width: 1100, height: 700}}],
    ["mac-webkit", webkit, {viewport: {width: 1440, height: 900}}],
    ["android-chromium", chromium, devices["Pixel 7"]],
    ["iphone-webkit", webkit, devices["iPhone 13"]]
];
const only = process.env.ONLY ? process.env.ONLY.split(",") : null;
const probe = () => {
    const vis = s => [...document.querySelectorAll(s)].find(n => n.getClientRects().length && !n.closest("[hidden],[inert]"));
    const left = s => { const n = vis(s); if (!n) return null;
        const w = document.createTreeWalker(n, NodeFilter.SHOW_TEXT); let t; while ((t = w.nextNode()) && !t.data.trim());
        if (t) { const r = document.createRange(); r.selectNodeContents(t); const b = r.getBoundingClientRect(); if (b.width) return Math.round(b.left); }
        const cs = getComputedStyle(n); return Math.round(n.getBoundingClientRect().left + parseFloat(cs.paddingLeft) + parseFloat(cs.borderLeftWidth)); };
    const main = document.querySelector(".workspace > main");
    return {heroText: left(".movie-hero-body h2, .movie-hero-body .movie-hero-title, .movie-hero-body"), shelfTitle: left(".movie-browse .movie-shelf > h2"),
        firstCard: left(".movie-browse .movie-shelf-scroll .movie-card"),
        detailHeader: left(":is(.movie-film-detail,.movie-show-detail) .movie-title-intro .movie-art, :is(.movie-film-detail,.movie-show-detail) .movie-art"),
        detailText: left(":is(.movie-film-detail,.movie-show-detail) .movie-title-text h2"),
        related: left(":is(.movie-film-detail,.movie-show-detail) .movie-related-header h2"),
        relatedCard: left(":is(.movie-film-detail,.movie-show-detail) .movie-shelf-scroll .movie-card"),
        back: left(":is(.movie-film-detail,.movie-show-detail) > .movie-title-back"),
        detailBox: (() => { const n = vis(".movie-film-detail, .movie-show-detail"); if (!n) return null; const r = n.getBoundingClientRect(); return [Math.round(r.left), Math.round(r.right)]; })(),
        sideScroll: [document.documentElement.scrollWidth - document.documentElement.clientWidth, main ? main.scrollWidth - main.clientWidth : null]};
};
(async () => {
    for (const [label, type, options] of profiles) {
        if (only && !only.includes(label)) continue;
        const browser = await type.launch();
        const page = await browser.newPage(options);
        page.setDefaultTimeout(15000);
        try {
            await page.route("**/*", r => new URL(r.request().url()).origin === origin ? r.continue() : r.abort());
            await page.request.post(origin + "/fixture/startup/" + (process.env.STARTUP || "movies-polish"));
            await page.goto(origin);
            await page.locator("#open-hub").click();
            await page.locator(".hub-card.hub-movies").click();
            await page.locator(".movie-browse .movie-shelf-scroll .movie-card").first().waitFor();
            if (process.env.NATIVE) await page.evaluate(() => { document.body.classList.add("native-titlebar"); document.body.style.setProperty("--caption-height", "48px"); });
            await page.waitForTimeout(1200);
            console.log(label, "home", JSON.stringify(await page.evaluate(probe)));
            const cards = page.locator(".movie-browse .movie-shelf-scroll .movie-card");
            const n = await cards.count(); const seen = new Set();
            for (let i = 0; i < n && seen.size < 2; i++) {
                const c = cards.nth(i); if (!(await c.isVisible())) continue;
                await c.click().catch(() => {});
                const kind = await page.waitForFunction(() => document.querySelector(".movie-film-detail:not([hidden])") ? "film" : document.querySelector(".movie-show-detail:not([hidden])") ? "series" : document.querySelector(".movie-collection-detail:not([hidden])") ? "collection" : null, null, {timeout: 4000}).then(h => h.jsonValue()).catch(() => null);
                if (kind && kind !== "collection" && !seen.has(kind)) {
                    seen.add(kind); await page.waitForTimeout(1000);
                    console.log(label, kind, JSON.stringify(await page.evaluate(probe)));
                    await page.screenshot({path: path.join(out, `${tag}-${label}-${kind}.png`)});
                }
                const back = page.locator(".movie-title-back:visible").first();
                if (await back.count()) await back.click().catch(() => {});
                await page.locator(".movie-browse:not([hidden])").waitFor().catch(() => {});
                await page.waitForTimeout(500);
            }
        } catch (e) { console.log(label, "FAILED", e.message.split("\n")[0]); }
        await browser.close();
    }
})();
