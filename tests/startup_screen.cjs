const assert = require("node:assert/strict");
const { constants, setPriority } = require("node:os");
const path = require("node:path");
const { chromium, webkit, devices } = require(process.env.PLAYWRIGHT_MODULE || require.resolve("playwright", {
    paths: [path.join(__dirname, ".."), path.resolve(__dirname, "../../agent-dock")]
}));

const output = path.join(__dirname, "../.local/verification");

async function inspectScene(page, finished = false) {
    await page.locator(".startup-screen").evaluate((screen, finished) => {
        const { left, right, top, bottom } = screen.getBoundingClientRect();
        const opening = screen.querySelector(".startup-window").getBoundingClientRect();
        const flight = screen.querySelector(".startup-flight").getBoundingClientRect();
        const word = screen.querySelector(".startup-word").getBoundingClientRect();
        const mark = screen.querySelector(".startup-mark").getBoundingClientRect();
        const track = screen.querySelector(".startup-line").getBoundingClientRect();
        if (document.documentElement.scrollWidth > document.documentElement.clientWidth)
            throw Error("Startup allows horizontal scrolling");
        if (Math.abs((mark.left + mark.right) / 2 - (left + right) / 2) > 1 || mark.bottom >= word.top || word.bottom >= track.top)
            throw Error("The house, wordmark and progress line are misaligned");
        for (const tile of screen.querySelectorAll(".startup-tile")) {
            const opacity = Number(getComputedStyle(tile).opacity);
            if (finished && opacity !== 1) throw Error("A landed tile is missing");
            if (opacity === 0) continue;
            const box = tile.getBoundingClientRect();
            const bounds = finished ? [opening] : [flight, { left, right, top, bottom }];
            if (bounds.some(limit => box.left < limit.left - 1 || box.right > limit.right + 1 ||
                box.top < limit.top - 1 || box.bottom > limit.bottom + 1))
                throw Error(`A tile is outside ${finished ? "the window" : "the visible flight area"}: ${tile.getAttribute("style")}`);
        }
        if (finished && screen.querySelector(".startup-line span").getBoundingClientRect().width < track.width - 1)
            throw Error("The progress line has not finished");
    }, finished);
}

async function checkProfile(origin, engine, name, { defaultBrowserType, ...options }) {
    const browser = await engine.launch({ headless: true });
    try {
        const page = await browser.newPage({ ...options, reducedMotion: "no-preference" });
        await page.route("**/*", route => new URL(route.request().url()).origin === origin ? route.continue() : route.abort());
        await page.goto(origin + "/outage/startup");
        const screen = page.getByRole("status", { name: "Opening FamilyHub" });
        const tiles = screen.locator(".startup-tile");
        const house = screen.locator(".startup-house");
        assert.equal(await tiles.count(), 10);
        assert.equal(await screen.locator(".startup-word").textContent(), "FamilyHub");
        assert.equal(await screen.getAttribute("aria-busy"), "true");
        await screen.locator(".startup-mark").evaluate(img => img.decode());
        assert.equal(await screen.evaluate(node => node.getAnimations({ subtree: true }).length), 0);
        await page.evaluate(() => window.familyhub.loadAppearance("startup-fixture"));
        const motion = await screen.evaluate(node => {
            const animations = node.getAnimations({ subtree: true });
            return {
                flights: animations.filter(a => a.animationName === "startup-flight" && a.playState === "running").length,
                properties: [...new Set(animations.flatMap(a => a.effect.getKeyframes().flatMap(Object.keys)))]
            };
        });
        // Android phones and TV boxes run in lite mode (tv-remote.js): effects off, so the intro is a still frame.
        if (/Android/.test(options.userAgent ?? "")) {
            assert.equal(motion.flights, 0);
            assert.equal(await page.evaluate(() => document.body.dataset.stars), "off");
            await page.screenshot({ path: path.join(output, `startup-${name}-still.png`), scale: "css" });
            console.log(`Startup intro passed on ${name} (still frame).`);
            return;
        }
        assert.equal(motion.flights, 10);
        assert.deepEqual(motion.properties.filter(property => ![
            "computedOffset", "offset", "easing", "composite", "opacity", "transform"
        ].includes(property)), []);

        const seek = time => screen.evaluate((node, time) => {
            for (const animation of node.getAnimations({ subtree: true })) {
                animation.pause();
                animation.currentTime = time;
            }
        }, time);
        const capture = state => page.screenshot({ path: path.join(output, `startup-${name}-${state}.png`), scale: "css" });
        const glow = () => house.evaluate(node => Number(getComputedStyle(node, "::before").opacity));
        await seek(350);
        const firstGlow = await glow();
        const firstFlight = await tiles.first().evaluate(node => getComputedStyle(node).transform);
        for (const time of [0, 350, 950, 1675, 1925, 2460, 2610, 3300]) {
            await seek(time);
            await inspectScene(page, time >= 2610);
            if (time === 950) await capture("near-tiles");
            if (time === 1675) await capture("distant-tiles");
            if (time === 2610) await capture("landed");
        }
        assert.notEqual(await tiles.first().evaluate(node => getComputedStyle(node).transform), firstFlight);
        assert.ok(await glow() > firstGlow);
        assert.equal(await screen.evaluate(node => node.getAnimations({ subtree: true })
            .some(a => a.animationName === "startup-glow" && a.effect.getTiming().iterations === Infinity)), true);

        await seek(950);
        await page.emulateMedia({ reducedMotion: "reduce" });
        await inspectScene(page, true);
        assert.equal(await screen.evaluate(node => node.getAnimations({ subtree: true }).length), 0);
        await capture("reduced-motion");
        await page.emulateMedia({ reducedMotion: "no-preference" });
        await page.evaluate(() => {
            window.familyhub.saveAppearance("startup-fixture", "classic", false, false);
            window.familyhub.loadAppearance("startup-fixture");
        });
        await inspectScene(page, true);
        assert.equal(await screen.evaluate(node => node.getAnimations({ subtree: true }).length), 0);
        await page.evaluate(() => {
            document.body.dataset.stars = "on";
            document.body.dataset.effects = "off";
        });
        await inspectScene(page, true);
        assert.equal(await screen.evaluate(node => node.getAnimations({ subtree: true }).length), 0);

        const windowCenter = () => screen.locator(".startup-window").evaluate(node => {
            const { x, y, width, height } = node.getBoundingClientRect();
            return [x + width / 2, y + height / 2];
        });
        const [startX, startY] = await windowCenter();
        await page.locator("#app-control").focus();
        await screen.evaluate(node => {
            delete document.body.dataset.effects;
            node.classList.add("is-leaving");
            node.setAttribute("aria-busy", "false");
        });
        assert.equal(await screen.getAttribute("aria-busy"), "false");
        const scale = () => house.evaluate(node => new DOMMatrix(getComputedStyle(node).transform).a);
        await seek(240);
        const earlyScale = await scale();
        await seek(600);
        assert.ok(await scale() > Math.max(earlyScale, 3));
        const [zoomX, zoomY] = await windowCenter();
        // WebKit rounds the scaled window position by up to about 2 px; Chromium stays under 0.2 px.
        assert.ok(Math.hypot(zoomX - startX, zoomY - startY) < 3, "Zoom stays centered on the house window");
        assert.equal(await page.evaluate(() => document.activeElement.id), "app-control");
        await seek(800);
        assert.equal(await screen.evaluate(node => Number(getComputedStyle(node).opacity)), 0);
        console.log(`Startup intro passed on ${name}.`);
    } finally {
        await browser.close();
    }
}

async function checkStartup(fixture) {
    const { hostname, origin } = new URL(fixture);
    assert.ok(["127.0.0.1", "localhost", "[::1]"].includes(hostname), "Use the loopback fixture.");
    for (const [engine, name, options] of [
        [chromium, "chromium-1280", { viewport: { width: 1280, height: 850 } }],
        [chromium, "chromium-2000", { viewport: { width: 2000, height: 1050 } }],
        [webkit, "desktop-webkit", devices["Desktop Safari"]],
        [chromium, "pixel7", devices["Pixel 7"]],
        [webkit, "iphone14", devices["iPhone 14"]]
    ]) await checkProfile(origin, engine, name, options);
}

function run() {
    setPriority(constants.priority.PRIORITY_BELOW_NORMAL);
    checkStartup(process.env.OUTAGE_FIXTURE_URL || "http://127.0.0.1:38870")
        .catch(error => { console.error(error); process.exitCode = 1; });
}

if (require.main === module) run();
module.exports = { checkStartup, run };
