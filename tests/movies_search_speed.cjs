// Starting and clearing a Movies search must not style the whole page once per row: that froze phones (1 Jan 2027).
// Counts the browser's style passes instead of milliseconds, so a busy computer gives the same answer.
const assert = require("node:assert/strict");
const { chromium, movieHomeFixture } = require("./movies_fixture.cjs");

(async () => {
    const browser = await chromium.launch();
    try {
        for (const viewport of [{width: 412, height: 860}, {width: 1600, height: 900}]) {
            const page = await browser.newPage({viewport});
            await movieHomeFixture(page);
            await page.locator(".movie-browse .movie-card").first().waitFor();
            await page.waitForTimeout(800);
            const rows = await page.locator(".movie-browse .movie-shelf:not([hidden])").count();
            assert.ok(rows >= 5, `the home needs several rows, has ${rows}`);
            // Each step runs its handler and two frames, which include the rows' size observer.
            const passes = async text => {
                const client = await page.context().newCDPSession(page);
                await client.send("Performance.enable");
                const count = async () => (await client.send("Performance.getMetrics")).metrics.find(metric => metric.name === "RecalcStyleCount").value;
                const before = await count();
                await page.evaluate(async text => {
                    const input = document.querySelector(".movie-search input");
                    input.value = text;
                    input.dispatchEvent(new InputEvent("input", {bubbles: true}));
                    for (let i = 0; i < 2; i++) await new Promise(requestAnimationFrame);
                }, text);
                const after = await count();
                await client.detach();
                return after - before;
            };
            // A row moved sideways still goes back to its start.
            const scrolled = await page.evaluate(() => {
                const lane = [...document.querySelectorAll(".movie-browse .movie-shelf-scroll")].find(node => node.scrollWidth > node.clientWidth + 50);
                lane.scrollLeft = lane.clientWidth;
                lane.dataset.moved = "";
                return lane.scrollLeft;
            });
            assert.ok(scrolled > 0);
            await page.waitForTimeout(300);
            const first = await passes("h"), cleared = await passes("");
            console.log(`${viewport.width}px: ${rows} rows, first letter ${first}, clearing ${cleared} style passes`);
            assert.ok(first <= 6, `the first letter took ${first} style passes`);
            assert.ok(cleared <= 8, `clearing took ${cleared} style passes`);
            await page.waitForTimeout(200);
            assert.deepEqual(await page.evaluate(() => {
                const lane = document.querySelector("[data-moved]"), cards = [...lane.querySelectorAll("[data-edge]")];
                return [lane.scrollLeft, cards[0].dataset.edge, lane.parentElement.querySelector(".movie-shelf-arrow").getAttribute("aria-disabled")];
            }), [0, "first", "true"]);
            await page.close();
        }
        console.log("movies search speed: passed");
    } finally { await browser.close(); }
})().catch(error => { console.error(error); process.exitCode = 1; });
