const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { chromium, webkit, devices } = require(require.resolve("playwright", { paths: [process.cwd(), path.resolve(__dirname, "../../agent-dock")] }));
const { origin, runWithFixture, fixturePage } = require("./music_popup_unification.cjs");
// The home screen is a set of app icons that always fits the window (owner, 25 Dec 2026: the last card lay under the
// phone's bottom row and the screen scrolled).
const out = path.resolve(process.argv[2] || path.join(__dirname, "../.local/full-run/hub-shots"));
const phone = devices["Pixel 7"], touch = { isMobile: true, hasTouch: true };
const profiles = [
    [chromium, "windows-chromium-1280", { viewport: { width: 1280, height: 720 } }],
    [chromium, "windows-chromium-2000", { viewport: { width: 2000, height: 1060 } }],
    [chromium, "windows-small-900", { viewport: { width: 900, height: 560 } }],
    [chromium, "tv-1920", { viewport: { width: 1920, height: 1080 } }],
    [chromium, "android-320", { ...phone, viewport: { width: 320, height: 568 } }],
    [chromium, "android-360", { ...phone, viewport: { width: 360, height: 640 } }],
    [chromium, "android-412", { ...phone, viewport: { width: 412, height: 800 } }],
    [chromium, "phone-landscape", { viewport: { width: 740, height: 360 }, ...touch }],
    [chromium, "tablet-800", { viewport: { width: 800, height: 1180 }, ...touch }],
    [webkit, "iphone13", devices["iPhone 13"]],
    [webkit, "mac-safari-engine-1280", { viewport: { width: 1280, height: 800 } }]
];

async function check(engine, name, options) {
    const browser = await engine.launch();
    try {
        const page = await fixturePage(browser, { ...options, reducedMotion: "reduce" });
        await page.goto(origin);
        await page.locator(".hub-card.hub-leaderboard").waitFor();
        await page.locator(".startup-screen").waitFor({ state: "detached" });
        await page.waitForFunction(() => [...document.querySelectorAll(".hub-icon img")].every(image => image.complete && image.naturalWidth));
        const home = await page.locator(".hub-icons").evaluate(icons => {
            const main = icons.closest("main"), row = document.querySelector(".sidebar"), box = node => node.getBoundingClientRect();
            const cards = [...icons.querySelectorAll(".hub-card")], bar = document.querySelector(".app-header");
            return {
                scroll: [main.scrollHeight - main.clientHeight, main.scrollWidth - main.clientWidth, document.scrollingElement.scrollHeight - innerHeight, document.documentElement.scrollWidth - innerWidth],
                top: Math.min(...cards.map(card => box(card).top)) - (bar.getClientRects().length ? box(bar).bottom : 0),
                bottom: (row.checkVisibility() ? box(row).top : innerHeight) - Math.max(...cards.map(card => box(card).bottom)),
                icons: cards.map(card => box(card.querySelector(".hub-icon"))).map(icon => [Math.round(icon.width), Math.round(icon.height), icon.left >= 0 && icon.right <= innerWidth]),
                names: cards.map(card => card.querySelector(".hub-name")).map(node => ({ text: node.textContent, lines: Math.round(box(node).height / parseFloat(getComputedStyle(node).lineHeight)), left: box(node).left, right: box(node).right, top: Math.round(box(node).top) }))
            };
        });
        await page.screenshot({ path: path.join(out, name + ".png"), animations: "disabled" });
        assert.equal(home.icons.length, 7); // Groceries joined on 17 Dec 2026
        assert.ok(home.scroll.every(room => room <= 0), `${name}: the home screen scrolls: ${home.scroll}`);
        assert.ok(home.top >= 0 && home.bottom >= 0, `${name}: icons under a bar: ${home.top}, ${home.bottom}`);
        assert.ok(home.icons.every(([width, height, inside]) => width >= 60 && width === height && inside), `${name}: ${JSON.stringify(home.icons)}`);
        for (const [index, item] of home.names.entries()) {
            assert.equal(item.lines, 1, `${name}: "${item.text}" wraps`);
            assert.ok(item.left >= 0 && item.right <= options.viewport.width, `${name}: "${item.text}" is cut off`);
            const next = home.names[index + 1];
            if (next && next.top === item.top) assert.ok(next.left - item.right >= 4, `${name}: "${item.text}" touches "${next.text}"`);
        }
        // Arrow keys walk the icons as they are laid out; Enter opens the one with the focus.
        const focused = () => page.evaluate(() => document.activeElement?.className ?? "");
        await page.locator(".hub-card.hub-music").focus();
        await page.keyboard.press("ArrowRight");
        await page.waitForFunction(() => document.activeElement?.classList.contains("hub-games"));
        await page.keyboard.press("ArrowDown");
        await page.waitForFunction(() => /hub-(fitness|groceries)/.test(document.activeElement?.className ?? ""));
        assert.match(await focused(), /hub-card/);
        await page.locator(".hub-card.hub-leaderboard").press("Enter");
        await page.locator('.workspace[data-app-view="Leaderboard"]').waitFor();
        console.log(name + " passed");
    } finally { await browser.close(); }
}

runWithFixture(async () => {
    fs.mkdirSync(out, { recursive: true });
    for (let index = 0; index < profiles.length; index += 4) await Promise.all(profiles.slice(index, index + 4).map(profile => check(...profile)));
}).catch(error => { console.error(error); process.exitCode = 1; });
