// An open Movies screen keeps working after the server restarts and forgets its media ticket (22 Dec 2026): it asks for one new
// ticket, repeats the library request and plays films from the new address.
const assert = require("node:assert/strict");
const {goHome} = require('./support/home.cjs');
const path = require("node:path");
const {chromium, webkit, devices} = require(require.resolve("playwright", {
    paths: [process.cwd(), path.resolve(__dirname, "../../agent-dock")]
}));
const origin = new URL(process.env.POPUP_URL || "http://127.0.0.1:38869");
assert.ok(["localhost", "127.0.0.1", "[::1]"].includes(origin.hostname), "Use a local popup fixture");
const at = target => new URL(target, origin).href;

async function check(engine, label, options) {
    const browser = await engine.launch();
    try {
        const page = await browser.newPage(options);
        page.setDefaultTimeout(10000);
        // Every address the player is given; the fixture has no film to send.
        await page.addInitScript(() => {
            window.streams = [];
            const {set, ...rest} = Object.getOwnPropertyDescriptor(HTMLMediaElement.prototype, "src");
            Object.defineProperty(HTMLMediaElement.prototype, "src", {...rest, set(value) { window.streams.push(String(value)); set.call(this, value); }});
        });
        await page.route("**/*", route => new URL(route.request().url()).origin === origin.origin ? route.continue() : route.abort());
        assert.ok((await page.request.post(at("/fixture/startup/movies-collections"))).ok());
        await page.goto(origin.href);
        await goHome(page);
        await page.locator(".hub-card.hub-movies").click();
        const wars = page.locator('[data-tmdb-id="11"]').first();
        await wars.waitFor();
        await page.waitForLoadState("networkidle");

        // What the title page says while the ticket works; the fixture has no trailers, so one message is normal.
        const film = page.getByRole("region", {name: "Star Wars", exact: true});
        const troubles = async () => {
            await film.waitFor();
            await page.waitForTimeout(1500);
            return film.getByText(/Could not|Try again/).filter({visible: true}).allInnerTexts();
        };
        await wars.press("Enter");
        const usual = await troubles();
        await film.getByRole("button", {name: "Back to titles"}).press("Enter");

        const ticket = await (await page.request.post(at("/fixture/movie-server-restart"))).json();
        await wars.press("Enter");
        const sessions = async () => (await page.request.get(at("/fixture/movie-sessions"))).json();
        for (const end = Date.now() + 8000; !(await sessions()) && Date.now() < end;) await page.waitForTimeout(100);
        assert.deepEqual(await troubles(), usual, label + ": the title page has no library error");
        assert.equal(await sessions(), 1, label + ": one new ticket is enough");
        // The film plays from the new address.
        await film.getByRole("button", {name: /^Play/}).first().press("Enter");
        const streams = () => page.evaluate(() => window.streams.filter(url => url.includes("/media/fixture")));
        for (const end = Date.now() + 5000; !(await streams()).length && Date.now() < end;) await page.waitForTimeout(100);
        const media = await streams();
        assert.ok(media.length && media.every(url => url.includes(`/media/fixture${ticket}/`)), label + ": the film plays with the new ticket " + media);
        console.log(label + " passed");
    } finally { await browser.close(); }
}

(async () => {
    await check(chromium, "windows-chromium", {viewport: {width: 1280, height: 720}});
    await check(webkit, "mac-webkit", {...devices["Desktop Safari"], viewport: {width: 1280, height: 800}});
    await check(chromium, "android-chromium", {...devices["Pixel 7"]});
    await check(webkit, "iphone-webkit", {...devices["iPhone 14"]});
})().catch(error => { console.error(error); process.exitCode = 1; });
