const path = require("node:path");
const repo = process.argv[2], out = process.argv[3];
const {chromium} = require(require.resolve("playwright", {paths: [path.resolve(repo, "../agent-dock")]}));
const origin = "http://127.0.0.1:38869";
(async () => {
    const browser = await chromium.launch();
    const page = await browser.newPage({viewport: {width: 1280, height: 800}});
    await page.route("**/*", route => new URL(route.request().url()).origin === origin ? route.continue() : route.abort());
    await page.request.post(origin + "/fixture/startup/movies-polish");
    await page.goto(origin);
    await page.locator("#open-hub").click();
    await page.locator(".hub-card.hub-movies").click();
    await page.locator(".movie-hero").first().waitFor({state: "attached"});
    await page.waitForTimeout(1200);
    console.log(JSON.stringify(await page.evaluate(async () => {
        const {movieLoading} = await import("/movie-preferences.js");
        const catalogue = document.querySelector(".movie-catalogue"), browse = catalogue.querySelector(".movie-browse");
        const box = node => { const r = node.getBoundingClientRect(); return [Math.round(r.left), Math.round(r.top), Math.round(r.right), Math.round(r.bottom)]; };
        const real = box(browse.querySelector(".movie-hero"));
        browse.hidden = true;
        const skeleton = movieLoading("home", 3);
        catalogue.prepend(skeleton);
        await new Promise(requestAnimationFrame);
        const result = {realHero: real, skeletonHero: box(skeleton.querySelector(".movie-hero")),
            skeletonShelf: box(skeleton.querySelector(".movie-shelf")), header: getComputedStyle(document.querySelector(".app-header")).backgroundColor};
        window.__skeleton = skeleton;
        return result;
    })));
    await page.screenshot({path: path.join(out, "real-skeleton.png")});
    console.log(JSON.stringify(await page.evaluate(() => {
        window.__skeleton.remove();
        document.querySelector(".movie-browse").hidden = false;
        document.querySelector(".movie-browse").dataset.bannerOff = "true";
        const r = document.querySelector(".workspace").getBoundingClientRect();
        return {bannerOffWorkspace: [r.left, r.top, r.right], bodyPad: getComputedStyle(document.body).paddingLeft};
    })));
    await browser.close();
})().catch(error => { console.error(error); process.exit(1); });
