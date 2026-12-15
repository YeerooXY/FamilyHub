// Opens Movies & TV in the real app host and reports where the top bar, banner and first shelf sit.
const path = require("node:path");
const repo = process.argv[2], out = process.argv[3], tag = process.argv[4] || "now";
const {chromium, webkit, devices} = require(require.resolve("playwright", {paths: [path.resolve(repo, "../agent-dock")]}));
const origin = "http://127.0.0.1:38869";
const profiles = [
    ["windows-chromium", chromium, {viewport: {width: 1280, height: 800}}],
    ["wide-chromium", chromium, {viewport: {width: 2560, height: 1400}}],
    ["mac-webkit", webkit, {viewport: {width: 1440, height: 900}}],
    ["android-chromium", chromium, devices["Pixel 7"]],
    ["iphone-webkit", webkit, devices["iPhone 13"]]
];
const only = process.env.ONLY ? process.env.ONLY.split(",") : null;

const probe = () => {
    const box = node => { if (!node || !node.getClientRects().length) return null;
        const r = node.getBoundingClientRect(); return [Math.round(r.left), Math.round(r.top), Math.round(r.right), Math.round(r.bottom)]; };
    const visible = selector => [...document.querySelectorAll(selector)].find(n => n.getClientRects().length && !n.closest("[hidden],[inert]"));
    const hero = visible(".movie-hero"), shelf = visible(".movie-shelf"), header = document.querySelector(".app-header");
    const search = visible(".header-search .movie-search") || visible(".movie-search");
    const top = document.elementFromPoint(innerWidth / 2, 2);
    const main = document.querySelector(".workspace > main");
    return {window: [innerWidth, innerHeight], header: box(header), headerBg: getComputedStyle(header).backgroundColor,
        search: box(search), hero: box(hero), heroRadius: hero && getComputedStyle(hero).borderRadius,
        heroText: box(visible(".movie-hero-body .movie-hero-controls") || visible(".movie-hero-body")),
        shelf: box(shelf), shelfTitle: box(shelf?.querySelector("h2")),
        topElement: top ? top.tagName.toLowerCase() + "." + [...top.classList].join(".") : null,
        pageScroll: [document.documentElement.scrollWidth - document.documentElement.clientWidth, main ? main.scrollWidth - main.clientWidth : null]};
};

(async () => {
    for (const [label, type, options] of profiles) {
        if (only && !only.includes(label)) continue;
        const browser = await type.launch();
        const page = await browser.newPage(options);
        page.setDefaultTimeout(15000);
        try {
            await page.route("**/*", route => new URL(route.request().url()).origin === origin ? route.continue() : route.abort());
            await page.request.post(origin + "/fixture/startup/movies-polish");
            await page.goto(origin);
            await page.locator("#open-hub").click();
            await page.locator(".hub-card.hub-movies").click();
            await page.locator(".movie-hero").first().waitFor({state: "attached"});
            if (process.env.NATIVE) await page.evaluate(() => {
                document.body.classList.add("native-titlebar");
                document.body.style.setProperty("--caption-height", "48px");
                document.body.style.setProperty("--window-controls-width", "138px");
            });
            await page.waitForTimeout(1500);
            // The host has no banner artwork; a bright local still shows what the top bar sits on.
            await page.evaluate(async () => {
                for (const slide of document.querySelectorAll(".movie-hero-slide")) {
                    let art = slide.querySelector(".movie-hero-art");
                    if (!art) { art = document.createElement("img"); art.className = "movie-hero-art"; art.alt = ""; slide.prepend(art); }
                    art.src = "/movie-art/movie.jpg";
                    await art.decode().catch(() => {});
                }
            });
            await page.waitForTimeout(300);
            console.log(label, JSON.stringify(await page.evaluate(probe)));
            await page.screenshot({path: path.join(out, `real-${tag}-${label}.png`)});
            if (process.env.SCROLL) {
                await page.evaluate(() => document.querySelector(".workspace > main").scrollBy(0, 300));
                await page.waitForTimeout(600);
                console.log(label + " scrolled", JSON.stringify(await page.evaluate(probe)));
                await page.screenshot({path: path.join(out, `real-${tag}-${label}-scrolled.png`)});
            }
        } catch (error) {
            console.log(label, "FAILED", error.message.split("\n")[0]);
            await page.screenshot({path: path.join(out, `real-${tag}-${label}-failed.png`)}).catch(() => {});
        }
        await browser.close();
    }
})();
