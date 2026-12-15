// Checks that the shared hover tooltip stays inside the visible page when the page has a scrollbar.
// Runs the tooltip code from app.js as it is now and as it was at HEAD.
const path = require("node:path");
const fs = require("node:fs");
const {execFileSync} = require("node:child_process");
const repo = process.argv[2];
const out = process.argv[3];
const {chromium, webkit} = require(require.resolve("playwright", {paths: [path.resolve(repo, "../agent-dock")]}));
const www = path.join(repo, "clients/FamilyHub.App/wwwroot");

const extract = source => {
    const start = source.indexOf("(() => {\n    let active, tip, observer;");
    const end = source.indexOf("})();", start) + 5;
    if (start < 0 || end < 5) throw Error("tooltip block not found");
    return source.slice(start, end);
};
const current = extract(fs.readFileSync(path.join(www, "app.js"), "utf8").replace(/\r\n/g, "\n"));
const before = extract(execFileSync("git", ["show", "HEAD:clients/FamilyHub.App/wwwroot/app.js"], {cwd: repo, encoding: "utf8"}).replace(/\r\n/g, "\n"));
const title = "Ask the server owner to enable downloads for your profile.";

(async () => {
    const results = [];
    for (const [engine, type] of [["chromium", chromium], ["webkit", webkit]]) {
        const browser = await type.launch(type === chromium ? {ignoreDefaultArgs: ["--hide-scrollbars"]} : {});
        for (const [label, code] of [["before", before], ["after", current]]) {
            const page = await browser.newPage({viewport: {width: 1280, height: 720}});
            await page.route("http://fixture.test/**", route => {
                const name = new URL(route.request().url()).pathname.slice(1);
                if (name) return route.fulfill({path: path.join(www, name)});
                return route.fulfill({contentType: "text/html", body: `<!doctype html>
                    <link rel="stylesheet" href="/tokens.css"><link rel="stylesheet" href="/player-native.css">
                    <style>html{overflow-y:scroll}body{margin:0;background:#111;height:3000px}
                    #action{position:absolute;right:4px;top:120px;width:44px;height:44px}</style>
                    <button id="action" type="button" aria-label="Download" title="${title}">D</button>
                    <script>${code}</script>`});
            });
            await page.goto("http://fixture.test/");
            await page.hover("#action");
            await page.waitForFunction(() => document.querySelector(".app-tooltip.is-visible"));
            await page.waitForTimeout(200);
            const m = await page.evaluate(() => {
                const r = document.querySelector(".app-tooltip").getBoundingClientRect();
                return {right: Math.round(r.right), left: Math.round(r.left), visibleWidth: document.documentElement.clientWidth,
                    innerWidth, text: document.querySelector(".app-tooltip").textContent};
            });
            await page.screenshot({path: path.join(out, `tooltip-${engine}-${label}.png`), clip: {x: 680, y: 60, width: 600, height: 140}});
            results.push({engine, label, ...m, scrollbar: m.innerWidth - m.visibleWidth, inside: m.right <= m.visibleWidth});
            await page.close();
        }
        await browser.close();
    }
    console.table(results);
    const after = results.filter(r => r.label === "after");
    if (!after.every(r => r.inside && r.text === title)) process.exit(1);
})().catch(error => { console.error(error); process.exit(1); });
