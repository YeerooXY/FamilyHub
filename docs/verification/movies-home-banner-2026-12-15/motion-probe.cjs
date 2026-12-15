// Reads the top bar's colour transition with standard motion, reduced motion and effects off, on desktop and phone.
const path = require("node:path");
const repo = process.argv[2];
const {chromium, devices} = require(require.resolve("playwright", {paths: [path.resolve(repo, "../agent-dock")]}));
const origin = "http://127.0.0.1:38869";
(async () => {
    const browser = await chromium.launch();
    for (const [label, options] of [["desktop", {viewport: {width: 1280, height: 800}}], ["phone", devices["Pixel 7"]]]) {
        for (const mode of ["standard", "reduced", "effects-off"]) {
            const page = await browser.newPage({...options, reducedMotion: mode === "reduced" ? "reduce" : "no-preference"});
            await page.route("**/*", route => new URL(route.request().url()).origin === origin ? route.continue() : route.abort());
            await page.request.post(origin + "/fixture/startup/movies-polish");
            await page.goto(origin);
            await page.locator("#open-hub").click();
            await page.locator(".hub-card.hub-movies").click();
            await page.locator(".movie-hero").first().waitFor({state: "attached"});
            await page.waitForTimeout(1000);
            if (mode === "effects-off") await page.evaluate(() => { document.body.dataset.effects = "off"; });
            const bar = label === "phone" ? ".header-search" : ".app-header";
            console.log(label, mode, await page.evaluate(selector => getComputedStyle(document.querySelector(selector)).transitionDuration, bar));
            await page.close();
        }
    }
    await browser.close();
})().catch(error => { console.error(error); process.exit(1); });
