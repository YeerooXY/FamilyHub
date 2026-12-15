const path = require("node:path");
const repo = process.argv[2];
const {chromium, webkit} = require(require.resolve("playwright", {paths: [path.resolve(repo, "../agent-dock")]}));
const origin = "http://127.0.0.1:38869";
(async () => {
    for (const [label, type] of [["chromium", chromium], ["webkit", webkit]]) {
        const browser = await type.launch();
        const page = await browser.newPage({viewport: {width: 1280, height: 800}});
        await page.route("**/*", route => new URL(route.request().url()).origin === origin ? route.continue() : route.abort());
        await page.request.post(origin + "/fixture/startup/movies-polish");
        await page.goto(origin);
        await page.locator("#open-hub").click();
        await page.locator(".hub-card.hub-movies").click();
        await page.locator(".movie-hero").first().waitFor({state: "attached"});
        await page.waitForTimeout(1200);
        await page.locator(".header-search input[type=search]").first().focus();
        const steps = [];
        for (let i = 0; i < 8; i++) {
            await page.keyboard.press(label === "webkit" ? "Alt+Tab" : "Tab");
            await page.waitForTimeout(250);
            steps.push(await page.evaluate(() => {
                const node = document.activeElement, r = node.getBoundingClientRect();
                const header = document.querySelector(".app-header").getBoundingClientRect();
                const name = node.getAttribute("aria-label") || node.textContent.trim().slice(0, 24) || node.tagName;
                const covered = node.closest(".app-header") ? false : r.top < header.bottom;
                return `${node === document.body ? "BODY" : name}${covered ? " [UNDER BAR]" : ""} @${Math.round(r.top)}`;
            }));
        }
        const back = await page.evaluate(() => { const m = document.querySelector(".workspace > main"); return [m.scrollTop, m.hasAttribute("data-movie-scrolled")]; });
        await page.keyboard.press("Shift+Tab");
        console.log(label, steps.join(" -> "), "| main scroll/marker:", JSON.stringify(back));
        await browser.close();
    }
})().catch(error => { console.error(error); process.exit(1); });
