// The "Playing on another device" bar: the green "Playing on" line sits on top; under it the song, then
// previous/play/next with the elapsed time, seek line and total time on PC, and a "Play here" button.
// Phones show the line, the song, play/pause and a "Play here" icon. The clock counts up while that device plays.
const assert = require("node:assert/strict");
const path = require("node:path");
const { chromium, webkit } = require(require.resolve("playwright", { paths: [process.cwd(), path.resolve(__dirname, "../../agent-dock")] }));
const wwwroot = path.join(__dirname, "../clients/FamilyHub.App/wwwroot");
const icon = '<svg class="icon" viewBox="0 0 24 24"><path d="M6 4h4v16H6zM14 4h4v16h-4z"/></svg>';
const html = `<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><link rel="stylesheet" href="/player-native.css">
<style>body{margin:0;background:#000;color:#fff;font:14px system-ui}.frame{position:fixed;left:0;right:0;bottom:0;height:var(--player-height);display:grid;grid-template-columns:1fr}.frame>.remote-mini{grid-area:1/1}
.cover{display:block;background:#345}.icon{fill:none;stroke:currentColor;stroke-width:2}</style>
<div class="frame"><div id="remote-now-playing" class="remote-mini" role="group">
<span class="remote-mini-line" role="status">${icon}<span>Playing on <strong>Phone</strong></span></span>
<div class="remote-mini-main"><span class="cover" style="width:44px;height:44px"></span><span class="remote-mini-copy"><strong>Alien Victory</strong><small>Starcadian</small></span></div>
<div class="remote-mini-center"><div class="remote-mini-buttons"><button id="remote-previous" class="quiet remote-mini-step" aria-label="Previous song on Phone">${icon}</button>
<button id="remote-toggle" class="remote-mini-toggle" aria-label="Pause on Phone">${icon}</button><button id="remote-next" class="quiet remote-mini-step" aria-label="Next song on Phone">${icon}</button></div>
<span class="remote-mini-seek"><span class="remote-clock" data-clock="at" data-clock-from="62" data-clock-duration="241" data-clock-running="true" aria-hidden="true">1:02</span>
<span class="remote-mini-progress"><span style="width:25%"></span></span><span class="remote-clock" aria-hidden="true">4:01</span></span></div>
<button id="remote-take-over" class="quiet remote-mini-here" aria-label="Move Alien Victory to this device">${icon}<span>Play here</span></button></div></div>`;
const clockScript = require("node:fs").readFileSync(path.join(wwwroot, "app.js"), "utf8").split("// Time labels on the")[1];
(async () => {
    for (const [engine, name, viewport] of [[chromium, "pc-1894", { width: 1894, height: 600 }], [webkit, "mac-1280", { width: 1280, height: 600 }], [chromium, "phone", { width: 412, height: 700 }]]) {
        const browser = await engine.launch(), page = await browser.newPage({ viewport });
        await page.route("http://t.test/**", route => {
            const n = new URL(route.request().url()).pathname.slice(1);
            return n ? route.fulfill({ path: path.join(wwwroot, n) }) : route.fulfill({ contentType: "text/html", body: html });
        });
        await page.goto("http://t.test/");
        await page.addScriptTag({ content: "// Time labels on the" + clockScript });
        const box = sel => page.locator(sel).first().evaluate(n => n.getBoundingClientRect().toJSON());
        const status = await box(".remote-mini-line"), song = await box(".remote-mini-main"), toggle = await box("#remote-toggle"), here = await box("#remote-take-over");
        const bar = await box(".remote-mini");
        assert.ok(status.bottom <= song.top + 1 && status.bottom <= toggle.top + 1, `${name}: the "Playing on" line sits on top`);
        assert.ok(status.top >= bar.top - 1 && here.bottom <= bar.bottom + 1 && toggle.bottom <= bar.bottom + 1, `${name}: everything fits the bar`);
        assert.ok(here.left >= toggle.right, `${name}: "Play here" sits to the right of play/pause`);
        assert.ok(here.width >= 44 && here.height >= (viewport.width > 720 ? 28 : 44), `${name}: "Play here" is a real target`);
        assert.ok(Math.abs((toggle.top + toggle.height / 2) - (here.top + here.height / 2)) < 2 || viewport.width > 720, `${name}: phone controls share one centre`);
        if (viewport.width > 720) {
            const [previous, next, line, first, last] = [await box("#remote-previous"), await box("#remote-next"), await box(".remote-mini-progress"), await box(".remote-clock"), await box(".remote-clock:last-child")];
            assert.ok(previous.right <= toggle.left && toggle.right <= next.left, `${name}: previous and next flank play/pause`);
            assert.ok(Math.abs((previous.top + previous.height / 2) - (toggle.top + toggle.height / 2)) < 1, `${name}: transport buttons share one centre`);
            assert.ok(toggle.bottom <= line.top - 1, `${name}: play button (${toggle.bottom}) sits above the line (${line.top})`);
            assert.ok(first.right <= line.left && line.right <= last.left, `${name}: times flank the line`);
            assert.ok(line.width > 300, `${name}: the line is wide (${line.width})`);
            assert.equal(await page.locator("#remote-take-over span").isVisible(), true, `${name}: "Play here" has a visible label`);
            const before = await page.locator("[data-clock=at]").innerText();
            await page.waitForTimeout(3400);
            const after = await page.locator("[data-clock=at]").innerText();
            assert.notEqual(before, after, `${name}: the clock moves while the other device plays`);
        } else {
            assert.equal(await page.locator(".remote-clock").first().isVisible(), false, "phones hide the time labels");
            assert.equal(await page.locator("#remote-previous").isVisible(), false, "phones keep previous and next in the full player");
        }
        await page.screenshot({ path: path.join(__dirname, "../docs/verification/remote-bar-2026-11-28-" + name + ".png"), clip: { x: 0, y: viewport.height - 110, width: viewport.width, height: 110 } });
        await browser.close();
    }
    console.log("Remote bar: line on top, full controls and Play here, no overlap, live clock.");
})().catch(e => { console.error(e); process.exit(1); });
