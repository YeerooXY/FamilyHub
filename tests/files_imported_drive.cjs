// The father's old drive in Files (owner, 12 Dec 2026): the server lists an extra space for his profile only. The tab
// appears after the first listing, the breadcrumb names it, a 2,000-item folder draws quickly, and arrow keys move across
// three tabs. Runs in Chromium and WebKit at desktop and phone width.
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { chromium, webkit, devices } = require(require.resolve("playwright", { paths: [process.cwd(), path.resolve(__dirname, "../../agent-dock")] }));

const app = "http://familyhub.test";
const wwwroot = path.join(__dirname, "../clients/FamilyHub.App/wwwroot");
const captures = path.join(__dirname, "../docs/verification/files-old-drive-2026-12-12");
const styles = fs.readFileSync(path.join(wwwroot, "index.html"), "utf8").match(/<link rel="stylesheet"[^>]*>/g).join("")
    + '<link rel="stylesheet" href="files.css">';

async function check(browser, label, profile, owner) {
    const page = await browser.newPage({ ...profile, locale: "en-GB", timezoneId: "UTC", reducedMotion: "reduce", colorScheme: "dark" });
    page.setDefaultTimeout(8000);
    const pageErrors = [];
    page.on("pageerror", (error) => pageErrors.push(error.message));
    await page.route(app + "/**", (route) => {
        const name = new URL(route.request().url()).pathname.slice(1);
        if (!name) return route.fulfill({ contentType: "text/html", body: `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">${styles}</head><body data-view="Files"><div class="workspace" data-app-view="Files"><main id="content" tabindex="-1"><h1 id="view-title">Files</h1><div id="host" class="files-host"></div></main></div></body></html>` });
        const asset = path.join(wwwroot, name);
        return fs.existsSync(asset) ? route.fulfill({ path: asset }) : route.fulfill({ status: 404 });
    });
    await page.goto(app + "/");
    await page.evaluate(async (owner) => {
        const now = Date.UTC(2026, 11, 12, 12) / 1000;
        const many = Array.from({ length: 2000 }, (_, i) => [`IMG_${String(i).padStart(4, "0")}.jpg`, "file", 2_400_000 + i]);
        const tree = {
            mine: { "": [["notes.txt", "file", 1200]] },
            drive: { "": [["Media", "dir"], ["Tarolo", "dir"]], Media: [["Pictures", "dir"], ["Music", "dir"]], "Media/Pictures": many }
        };
        const reply = (status, body) => JSON.stringify({ status, body: body === undefined ? "" : JSON.stringify(body) });
        const bridge = { invokeMethodAsync: async (name, ...args) => {
            if (name !== "FilesCall") return null;
            const u = new URL(args[1], "http://x"), space = u.searchParams.get("space"), dir = u.searchParams.get("path") || "";
            if (u.pathname !== "/api/files/list") return reply(404, { error: "Not in this test." });
            if (space === "drive" && !owner) return reply(404, { error: "That space is not available." });
            const rows = (tree[space]?.[dir] ?? []).map(([n, t, s]) => ({ name: n, type: t, size: s ?? 0, modified: now - 86400, owner: null }));
            return reply(200, { space, path: dir, entries: rows, spaces: owner ? [{ space: "drive", label: "Old drive" }] : [] });
        } };
        const { openFiles } = await import("/files.js");
        window.screen1 = openFiles(document.getElementById("host"), bridge, { server: "https://server.test" });
    }, owner);
    await page.getByRole("button", { name: "Preview notes.txt" }).waitFor();
    const drive = page.getByRole("tab", { name: "Old drive" });
    if (!owner) {
        assert.equal(await drive.count(), 0, `${label}: other profiles never see the old drive`);
        assert.equal(await page.getByRole("tab").count(), 2);
        await page.close();
        return;
    }
    await drive.waitFor();
    assert.equal(await page.getByRole("tab").count(), 3);
    await page.getByRole("tab", { name: "My files" }).focus();
    await page.keyboard.press("ArrowLeft");
    await page.getByRole("button", { name: "Open folder Media" }).waitFor();
    assert.equal(await drive.getAttribute("aria-selected"), "true", `${label}: arrow keys reach the third tab`);
    assert.equal(await page.evaluate(() => document.activeElement?.textContent), "Old drive");
    assert.equal(await page.locator(".files-crumb").first().textContent(), "Old drive");
    await page.screenshot({ path: path.join(captures, `${label}-root.png`) });
    await page.getByRole("button", { name: "Open folder Media" }).click();
    await page.getByRole("button", { name: "Open folder Pictures" }).click();
    const started = Date.now();
    await page.getByRole("button", { name: "Preview IMG_1999.jpg" }).waitFor({ state: "attached" });
    const took = Date.now() - started;
    console.log(`${label}: 2,000 items drawn in ${took} ms`);
    assert.ok(took < 4000, `${label}: a 2,000-item folder draws within 4 s`);
    assert.equal(await page.locator(".files-tile").count(), 2000);
    assert.equal(await page.evaluate(() => [document.documentElement, document.getElementById("content")].every((n) => n.scrollWidth <= n.clientWidth)), true);
    assert.deepEqual(await page.locator(".files-crumb").allTextContents(), ["Old drive", "Media", "Pictures"]);
    await page.screenshot({ path: path.join(captures, `${label}-pictures.png`) });
    await page.locator(".files-crumb", { hasText: "Old drive" }).click();
    await page.getByRole("button", { name: "Open folder Tarolo" }).waitFor();
    assert.deepEqual(pageErrors, []);
    await page.evaluate(() => window.screen1.close());
    await page.close();
}

(async () => {
    for (const [engine, profiles] of [
        [chromium, [["windows-1280", { viewport: { width: 1280, height: 800 } }], ["android-pixel-7", { ...devices["Pixel 7"], viewport: { width: 412, height: 760 } }]]],
        [webkit, [["mac-safari", { viewport: { width: 1280, height: 800 } }], ["iphone-13", { ...devices["iPhone 13"], viewport: { width: 390, height: 760 } }]]],
    ]) {
        const browser = await engine.launch();
        try {
            for (const [label, profile] of profiles) {
                await check(browser, label, profile, true);
                await check(browser, label + "-other-profile", profile, false);
            }
        } finally { await browser.close(); }
    }
    console.log("Old drive verified: owner-only tab, breadcrumb, 2,000-item folder, keyboard, in Chromium and WebKit.");
})().catch((error) => { console.error(error); process.exit(1); });
