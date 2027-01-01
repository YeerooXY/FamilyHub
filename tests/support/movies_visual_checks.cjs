const assert = require("node:assert/strict");
const {goHome} = require('./home.cjs');

async function verifySeries({page, label, options, shelves, geometry, capture, holdEpisodes, recoverEpisodes,
    importEpisodes, desktop, checkDetailFrame, checkCastNames, focus, minTarget}) {
    const show = shelves.locator('.movie-card[data-item-id="s"]');
    await show.press("Space");
    const seriesView = page.getByRole("region", {name:"Harbour Town", exact:true});
    await seriesView.locator(".movie-loading-pill").first().waitFor();
    const placeholderStill = seriesView.locator(".movie-loading .movie-episode-still").first();
    const stillSize = await placeholderStill.evaluate(geometry);
    await capture("series-loading");
    holdEpisodes();
    const retry = seriesView.getByRole("button", {name:"Retry library check"});
    await retry.waitFor();
    assert.equal(await seriesView.evaluate(node => getComputedStyle(node).animationName), "none",
        `${label}: full-bleed series details open without a page transition`);
    assert.equal(await focus(seriesView.getByRole("heading", {name:"Harbour Town", exact:true})), true);
    assert.equal(await seriesView.getByText("Not in library", {exact:true}).count(), 0);
    await capture("library-check-error");
    recoverEpisodes();
    await retry.press("Enter");
    await retry.waitFor({state:"hidden"});
    const seasons = seriesView.getByRole("group", {name:"Seasons"});
    const season = number => seasons.getByRole("button", {name:`Season ${number}`, exact:true});
    await season(6).waitFor();
    assert.equal(await seriesView.getByText("6 seasons", {exact:true}).count(), 0);
    assert.equal(await seasons.getByRole("button").count(), 6);
    assert.equal(await focus(season(1)), true);
    assert.equal(await page.getByRole("searchbox").count(), 0);
    assert.equal(await season(1).getAttribute("aria-pressed"), "true");
    assert.equal(await seriesView.locator(".movie-season-state, .movie-season-counts").count(), 0);
    assert.doesNotMatch(await seriesView.locator(".movie-season").innerText(), /\bwatched\b/i);
    for (const [name, expected] of [["Pilot, watched", 100], ["The Move, 40% watched", 40]]) {
        const episode = seriesView.getByRole("button", {name, exact: true});
        await episode.waitFor();
        assert.deepEqual(await episode.locator("progress").evaluate(node =>
            [node.value, node.getAttribute("aria-hidden"), (() => {
                // Chromium does not compute styles for ::-webkit-progress-value, so read the fill rule that applies.
                const fills = [];
                const walk = rules => { for (const rule of rules) {
                    if (rule.styleSheet) walk(rule.styleSheet.cssRules);
                    else if (rule.cssRules && !rule.selectorText) walk(rule.cssRules);
                    else for (const part of (rule.selectorText || "").split(",")) {
                        const base = part.trim().replace(/::-webkit-progress-value$/, "");
                        if (base !== part.trim() && node.matches(base)) fills.push(rule.style.background || rule.style.backgroundColor);
                    }
                } };
                for (const sheet of document.styleSheets) try { walk(sheet.cssRules); } catch {}
                return fills.at(-1);
            })()]),
        [expected, "true", "var(--fh-success)"], "watched episode bars fill with the success green");
    }
    await seriesView.getByText("36 min", {exact:true}).waitFor();
    assert.equal(await seriesView.locator('[data-episode="1"] .movie-episode-number').textContent(), "1. ");
    assert.match(await seriesView.locator('[data-episode="1"] button strong').textContent(), /Pilot$/);
    assert.match(await seriesView.locator('[data-episode="2"] button strong').textContent(), /The Move$/);
    assert.equal(await seriesView.locator('[data-episode="4"] button strong').textContent(), "Episode 4");
    await seriesView.locator('[data-episode="2"]').getByRole("button", {name:"Delete source file"}).waitFor({state:"detached"});
    const image = seriesView.locator(".movie-episode-still img").first();
    await image.waitFor();
    (await seriesView.locator(".movie-episode-still").first().evaluate(geometry)).forEach((size, axis) =>
        assert.ok(Math.abs(size - stillSize[axis]) <= .5, label + " loading and loaded episode stills differ"));
    await page.waitForFunction(img => img.naturalWidth > 0, await image.elementHandle());
    const continueEpisode = seriesView.getByRole("button", {name: "Resume S1 E2 from 14:48", exact:true});
    await continueEpisode.waitFor();
    await seriesView.getByRole("list", {name:"Cast", exact:true}).waitFor();
    const seriesPoster = seriesView.locator(".movie-title-intro .movie-art img");
    await page.waitForFunction(image => image.naturalWidth > 0, await seriesPoster.elementHandle());
    assert.ok(await seriesView.locator(".movie-cast li:not([hidden])").count() >= 2);
    const addEpisodeAudio = seriesView.locator('[data-episode="2"]').getByRole("button", {name:"Add audio track for The Move"});
    assert.equal(await addEpisodeAudio.count(), 0);
    const relatedSeries = seriesView.locator('.movie-shelf[data-format="related"]');
    await relatedSeries.locator(".movie-card").first().waitFor();
    if (desktop) {
        await checkDetailFrame(seriesView);
        await checkCastNames(seriesView);
        assert.equal(await relatedSeries.evaluate(node => node.closest(".movie-show-episodes") !== null), true);
    }
    await capture("series");
    const nextSeasons = seriesView.getByRole("button", {name:"Next seasons"});
    if (await nextSeasons.isVisible()) {
        await nextSeasons.press("Enter");
        await page.waitForFunction(node => node.scrollLeft > 0, await seasons.elementHandle());
    }
    await season(2).focus();
    await page.keyboard.press("Shift+Tab");
    assert.equal(await focus(season(1)), true);
    await page.keyboard.press("Tab");
    assert.equal(await focus(season(2)), true);
    await page.keyboard.press("Space");
    await seriesView.locator('[data-season="2"]').waitFor();
    assert.equal(await season(2).getAttribute("data-downloading"), null);
    assert.equal(await season(6).getAttribute("data-downloading"), "");
    await continueEpisode.waitFor();
    await season(3).press("Enter");
    const find3 = seriesView.getByRole("button", {name:"Find season 3", exact:true});
    await find3.waitFor();
    importEpisodes();
    await page.evaluate(() => dispatchEvent(new Event("focus")));
    await seriesView.getByRole("button", {name: "1. Return to port", exact: true}).waitFor();
    await continueEpisode.waitFor();
    assert.equal(await season(3).getAttribute("aria-pressed"), "true");
    await season(4).press("Enter");
    const find = seriesView.getByRole("button", {name:"Find season 4", exact:true});
    await find.waitFor();
    assert.ok((await find.boundingBox()).height >= minTarget);
    await capture("missing-season");
    await find.focus();
    await page.keyboard.press("Escape");
    assert.equal(await focus(show), true);
    await page.evaluate(() => { document.body.dataset.effects = "off"; window.failSeriesRelated = true; });
    await show.press("Space");
    assert.equal(await seriesView.evaluate(node => getComputedStyle(node).animationName), "none");
    const relatedRetry = relatedSeries.getByRole("button", {name:"Related series are unavailable. Retry"});
    await relatedRetry.waitFor();
    assert.equal(await relatedRetry.textContent(), "");
    assert.equal(await relatedRetry.locator("svg").count(), 1);
    assert.equal(await relatedSeries.locator(".movie-shelf-lane").count(), 0);
    assert.ok((await relatedSeries.boundingBox()).height <= (await relatedRetry.boundingBox()).height + 1,
        label + " failed related shelf reserves only the retry row");
    await page.evaluate(() => { delete document.body.dataset.effects; });
    await season(4).press("Enter");
    if (options.hasTouch) await find.tap();
    else await find.press("Enter");
    assert.equal(await page.getByRole("searchbox").inputValue(), "Harbour Town S04");
    assert.equal(await focus(page.getByRole("button", {name:"Search", exact:true})), true);
    await page.getByRole("list", {name:"Release results"}).getByText("Season 4", {exact:true}).waitFor();
    assert.equal(await page.evaluate(() => window.releaseQuery), "Harbour Town S04");
    await capture("search");

}

async function verifyRazorShell(browser, url) {
    assert.ok(["localhost", "127.0.0.1", "[::1]"].includes(new URL(url).hostname), "Use a local Razor stub");
    const page = await browser.newPage();
    try {
        page.setDefaultTimeout(8000);
        await page.route("**/*", route => new URL(route.request().url()).origin === new URL(url).origin
            ? route.continue() : route.abort());
        assert.ok((await page.request.post(new URL("/fixture/startup/movies-polish", url).href)).ok());
        await page.goto(url);
        await goHome(page);
        await page.locator(".hub-card.hub-movies").click();
        await page.locator(".app-header .movie-search").waitFor();
        await page.getByRole("button", {name: /^Harbour Town/}).press("Enter");
        await page.getByRole("button", {name: "Season 1", exact: true}).press("Enter");
        const still = page.locator('[data-season="1"] img').first();
        await still.waitFor();
        await page.waitForFunction(image => image.naturalWidth > 0, await still.elementHandle());
        assert.equal(await page.getByRole("heading", {name: "Movies & TV", exact: true}).count(), 1);
        const back = page.getByRole("button", {name:"Go back", exact:true});
        const forward = page.getByRole("button", {name:"Go forward", exact:true});
        const series = page.locator(".movie-show-detail"); // the home banner is a region with the same name
        assert.equal(await back.getAttribute("aria-disabled"), "false");
        assert.equal(await forward.getAttribute("aria-disabled"), "true");
        await back.press("Enter");
        await series.waitFor({state:"hidden"});
        await page.getByRole("button", {name:"Harbour Town", exact:true}).waitFor();
        await back.press("Enter");
        await page.waitForFunction(() => document.activeElement?.id === "header-back" &&
            document.activeElement.getAttribute("aria-disabled") === "true");
        await forward.press("Enter");
        await page.getByRole("button", {name:"Harbour Town", exact:true}).waitFor();
        await forward.press("Enter");
        await series.waitFor();
        await page.waitForFunction(() => document.activeElement?.id === "header-forward" &&
            document.activeElement.getAttribute("aria-disabled") === "true");
        await forward.press("Space");
        assert.equal(await series.isVisible(), true);
    } finally {
        await page.close();
    }
}

module.exports = {verifySeries, verifyRazorShell};
