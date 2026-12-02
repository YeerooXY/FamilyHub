const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const {chromium, webkit, devices} = require(require.resolve("playwright", {
    paths: [process.cwd(), path.resolve(__dirname, "../../agent-dock")]
}));

const origin = new URL(process.env.POPUP_URL || "http://127.0.0.1:38869");
assert.ok(["localhost", "127.0.0.1", "[::1]"].includes(origin.hostname), "Use a local popup fixture");
const output = path.resolve(process.argv[2] || path.join(__dirname, "../docs/verification/movie-collections"));
const focused = locator => locator.evaluate(node => document.activeElement === node);

async function check(browser, label, options) {
    const page = await browser.newPage(options);
    page.setDefaultTimeout(10000);
    await page.route("**/*", route => new URL(route.request().url()).origin === origin.origin
        ? route.continue() : route.abort());
    try {
        const fixture = await (await page.request.get(new URL("/api/movies/collections", origin).href)).json();
        assert.ok(fixture.collections.some(group => group.items.length === 1), "Fixture sends a single-title group");
        assert.ok((await page.request.post(new URL("/fixture/startup/movies-collections", origin).href)).ok());
        await page.goto(origin.href);
        await page.getByRole("button", {name: "Switch apps"}).click();
        await page.locator("#app-switcher").getByRole("button", {name: "Movies & TV", exact: true}).click();

        const shelf = page.locator(".movie-collection-group").filter({
            has: page.getByRole("heading", {name: "Star Wars Collection", exact: true})
        });
        await shelf.waitFor();
        assert.equal(await page.locator(".movie-collection-group").count(), 2);
        assert.equal(await page.getByRole("heading", {name: "Standalone Collection"}).count(), 0);
        assert.equal(await shelf.locator(".movie-collection-count").textContent(), "2 of 7 on the server");
        const cards = shelf.locator(".movie-collection-card");
        const wars = shelf.locator('[data-tmdb-id="11"]'), jedi = shelf.locator('[data-tmdb-id="1892"]');
        const phantom = shelf.locator('[data-tmdb-id="1894"]');
        assert.equal(await cards.first().getAttribute("data-tmdb-id"), "11");
        assert.ok(await wars.locator(".movie-card-owned").isVisible());
        assert.equal(await jedi.locator(".movie-collection-request-badge").textContent(), "Not on the server");
        assert.equal(await phantom.locator(".movie-art").getAttribute("data-initial"), "T");
        const hues = await cards.locator(".movie-art").evaluateAll(nodes =>
            nodes.map(node => node.style.getPropertyValue("--art-hue")));
        assert.ok(new Set(hues).size > 1);
        assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth &&
            [...document.querySelectorAll(".movie-collection-group")].every(row => row.scrollWidth <= row.clientWidth)), true);

        await shelf.locator("h2").scrollIntoViewIfNeeded();
        await page.screenshot({path: path.join(output, label + "-shelf.png")});
        const arrow = shelf.getByRole("button", {name: "Next titles in Star Wars Collection"});
        if (options.hasTouch) {
            assert.equal(await arrow.isVisible(), false);
        } else {
            await wars.hover();
            await page.waitForFunction(node => getComputedStyle(node).opacity === "1", await arrow.elementHandle());
            assert.equal(await arrow.evaluate(node => getComputedStyle(node).borderRadius), "50%");
            await arrow.click();
            await page.waitForFunction(node => node.scrollLeft > 0, await shelf.locator(".movie-shelf-scroll").elementHandle());
        }

        const story = shelf.getByRole("button", {name: "Story order"});
        const release = shelf.getByRole("button", {name: "Release order"});
        await story.press("Space");
        assert.equal(await story.getAttribute("aria-pressed"), "true");
        assert.ok(await focused(story));
        assert.equal(await cards.first().getAttribute("data-tmdb-id"), "1894");
        await release.press("Enter");
        assert.equal(await cards.first().getAttribute("data-tmdb-id"), "11");

        if (label === "tv-chromium-1920") {
            await page.evaluate(() => { document.documentElement.dataset.device = "tv"; });
            await wars.press("ArrowRight");
            assert.ok(await focused(cards.nth(1)));
            await page.keyboard.press("ArrowDown");
            const second = page.locator(".movie-collection-group").nth(1);
            assert.ok(await second.evaluate(node => node.contains(document.activeElement)));
            await page.keyboard.press("ArrowUp");
            assert.ok(await shelf.evaluate(node => node.contains(document.activeElement)));
            assert.equal(await page.evaluate(() => getComputedStyle(document.activeElement).outlineWidth), "4px");
        }
        if (options.reducedMotion === "reduce") {
            await wars.focus();
            assert.equal(await wars.evaluate(node => node.getAnimations().filter(animation => animation.playState === "running").length), 0);
        }

        await wars.press("Enter");
        const film = page.getByRole("region", {name: "Star Wars", exact: true});
        await film.waitFor();
        assert.equal(await film.getByRole("button", {name: "Find Star Wars"}).count(), 0);
        await film.getByRole("button", {name: "Back to titles"}).press("Enter");
        await shelf.waitFor();

        const dialog = page.getByRole("dialog", {name: "Request this film"});
        await phantom.press("Enter");
        await dialog.waitFor();
        const cancel = dialog.getByRole("button", {name: "Cancel"});
        const confirm = dialog.getByRole("button", {name: "Request", exact: true});
        assert.ok(await focused(cancel));
        await page.keyboard.press("Tab");
        assert.ok(await focused(confirm));
        await page.keyboard.press("Shift+Tab");
        assert.ok(await focused(cancel));
        await page.keyboard.press("Escape");
        await dialog.waitFor({state: "hidden"});
        assert.ok(await focused(phantom));
        await phantom.press("Space");
        await confirm.click();
        await dialog.getByText("Could not confirm the request. Try again.", {exact: true}).waitFor();
        assert.equal(await confirm.getAttribute("aria-disabled"), null);
        await cancel.click();
        await dialog.waitFor({state: "hidden"});
        assert.equal(await phantom.getAttribute("data-collection-state"), "missing");

        await jedi.click();
        await dialog.waitFor();
        await page.screenshot({path: path.join(output, label + "-request.png")});
        await confirm.click();
        await dialog.waitFor({state: "hidden"});
        assert.equal(await jedi.locator(".movie-collection-request-badge").textContent(), "Requested");
        assert.equal(await jedi.getAttribute("aria-disabled"), "true");
        assert.ok(await focused(jedi));
        assert.equal(await shelf.locator(".movie-collection-count").textContent(), "3 of 7 on the server");
        await page.getByRole("status").filter({hasText: "Requested Return of the Jedi."}).waitFor();
        await page.screenshot({path: path.join(output, label + "-requested.png")});
        await story.press("Enter");
        assert.equal(await jedi.locator(".movie-collection-request-badge").textContent(), "Requested");
        console.log(label + " passed");
    } finally {
        await page.close();
    }
}

(async () => {
    fs.mkdirSync(output, {recursive: true});
    const profiles = [
        [chromium, "windows-chromium-1280", {viewport: {width: 1280, height: 850}}],
        [chromium, "windows-chromium-2000", {viewport: {width: 2000, height: 1000}}],
        [webkit, "mac-webkit-1280", {viewport: {width: 1280, height: 850}}],
        [chromium, "android-pixel7", devices["Pixel 7"]],
        [webkit, "iphone13", {...devices["iPhone 13"], reducedMotion: "reduce"}],
        [chromium, "tv-chromium-1920", {viewport: {width: 1920, height: 1080}}]
    ];
    for (const [engine, label, {defaultBrowserType, ...options}] of profiles) {
        const browser = await engine.launch({headless: true});
        try {
            await check(browser, label, options);
        } finally {
            await browser.close();
        }
    }
})().catch(error => { console.error(error); process.exitCode = 1; });
