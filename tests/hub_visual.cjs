const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { chromium, webkit, devices } = require(require.resolve("playwright", { paths: [process.cwd(), path.resolve(__dirname, "../../agent-dock")] }));
const { origin, runWithFixture, fixturePage } = require("./music_popup_unification.cjs");
const out = path.resolve(process.argv[2] || path.join(__dirname, "../.local/full-run/hub-shots"));
const profiles = [
    [chromium, "windows-chromium-1280", { viewport: { width: 1280, height: 800 } }],
    [chromium, "windows-chromium-1920", { viewport: { width: 1920, height: 1080 } }],
    [chromium, "android-pixel7", devices["Pixel 7"]],
    [webkit, "iphone13", devices["iPhone 13"]],
    [webkit, "mac-safari-engine-1280", { viewport: { width: 1280, height: 800 } }]
];

runWithFixture(async () => {
    fs.mkdirSync(out, { recursive: true });
    for (const [engine, name, options] of profiles) {
        const browser = await engine.launch();
        try {
            const page = await fixturePage(browser, options);
            await page.goto(origin);
            await page.locator(".hub-card.hub-leaderboard").waitFor();
            const metrics = await page.locator(".hub-apps").evaluate(hub => {
                const main = hub.closest("main");
                return {
                    fits: main.scrollWidth <= main.clientWidth && document.documentElement.scrollWidth <= innerWidth,
                    tiles: [...hub.querySelectorAll(".hub-card")].map(card => {
                        const box = card.getBoundingClientRect();
                        const art = [...card.querySelectorAll(".hub-art > *")].some(node => {
                            const r = node.getBoundingClientRect();
                            return r.right > box.left && r.left < box.right && r.bottom > box.top && r.top < box.bottom;
                        });
                        return { width: box.width, height: box.height, art };
                    })
                };
            });
            assert.equal(metrics.tiles.length, 7); // Groceries joined on 17 Dec 2026
            assert.ok(metrics.fits, name + " hub fits the viewport");
            await page.screenshot({path: path.join(out, name + ".png"), animations: "disabled"});
            assert.ok(metrics.tiles.every(tile => tile.width >= 44 && tile.height >= 44 && tile.art), JSON.stringify(metrics.tiles));
            console.log(name + " passed");
        } finally { await browser.close(); }
    }
}).catch(error => { console.error(error); process.exitCode = 1; });
