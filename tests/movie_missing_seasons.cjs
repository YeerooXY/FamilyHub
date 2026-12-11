const assert = require('node:assert/strict');
const path = require('node:path');
const root = path.resolve(__dirname, '..');
const {chromium, webkit, devices} = require(require.resolve('playwright', {paths: [root, path.resolve(root, '../agent-dock')]}));
const {origin, runWithFixture, fixturePage} = require('./music_popup_unification.cjs');

// Get missing seasons (11 Dec 2026): the plan opens in place on the series page and one button sends every download.
const capture = process.env.MOVIE_CAPTURE;

async function check(name, engine, options, touch) {
    const browser = await engine.launch();
    try {
        const page = await fixturePage(browser, {...options, colorScheme: 'dark', reducedMotion: 'reduce'});
        const errors = [];
        page.on('pageerror', error => errors.push(error.message));
        const press = control => touch ? control.tap() : control.click();
        const focused = className => page.waitForFunction(name => document.activeElement?.classList.contains(name), className);
        await page.goto(origin);
        await page.locator('.startup-screen').waitFor({state: 'detached', timeout: 15000});
        await press(page.locator('.hub-card.hub-movies'));
        await press(page.getByRole('button', {name: 'Harbour Town', exact: true}).first());
        const detail = page.getByRole('region', {name: 'Harbour Town', exact: true});
        await detail.waitFor();

        const open = detail.getByRole('button', {name: 'Get missing seasons'});
        await open.waitFor();
        await press(open);
        const panel = detail.getByRole('region', {name: 'Missing seasons'});
        await panel.waitFor();
        assert.equal(await page.locator('dialog[open]').count(), 0, 'The plan opens in place, not in a popup');
        const download = panel.getByRole('button', {name: 'Download', exact: true});
        await download.waitFor();
        await focused('movie-missing-download');
        assert.match(await panel.locator('.movie-missing-status').textContent(), /One download holds Seasons 2 to 3/);
        const row = panel.locator('li');
        assert.equal(await row.count(), 1);
        assert.match(await row.textContent(), /Seasons 2 to 3.*Harbour\.Town\.S02-S03.*8\.4 GB, 21 sharing.*1080p/);
        assert.ok(await page.evaluate(() => document.scrollingElement.scrollWidth <= document.scrollingElement.clientWidth + 1),
            'The plan adds no sideways scroll');
        const box = await row.boundingBox(), panelBox = await panel.boundingBox();
        assert.ok(box.x >= panelBox.x && box.x + box.width <= panelBox.x + panelBox.width + 1, 'The row stays inside the panel');
        if (capture) await page.screenshot({path: path.join(capture, name + '-missing-seasons.png')});

        if (touch) await download.tap(); else { await download.focus(); await page.keyboard.press('Enter'); }
        await panel.getByText('Sent', {exact: true}).waitFor();
        await panel.getByText('Downloads started. The seasons appear in your library when they finish.').waitFor();
        const started = panel.getByRole('button', {name: 'Downloads started'});
        assert.equal(await started.getAttribute('aria-disabled'), 'true');
        await focused('movie-missing-download');
        if (capture) await page.screenshot({path: path.join(capture, name + '-missing-seasons-sent.png')});

        await press(panel.getByRole('button', {name: 'Close', exact: true}));
        await panel.waitFor({state: 'hidden'});
        await focused('movie-missing-open');

        // A series outside the library offers every aired season from its search result page.
        await press(detail.getByRole('button', {name: 'Back to titles'}));
        const input = page.getByRole('searchbox', {name: 'Search movies and TV'});
        await input.fill('Lighthouse');
        await input.press('Enter');
        await press(page.locator('[data-movie-matches]').getByRole('button', {name: /Lighthouse Keepers/}).first());
        const lookup = page.getByRole('region', {name: 'Lighthouse Keepers', exact: true});
        await lookup.waitFor();
        const all = lookup.getByRole('button', {name: 'Get all seasons'});
        await all.waitFor();
        await press(all);
        const allPanel = lookup.getByRole('region', {name: 'All seasons'});
        await allPanel.waitFor();
        await focused('movie-missing-download');
        assert.match(await allPanel.locator('.movie-missing-status').textContent(), /One download holds Seasons 1 to 3/);
        assert.match(await allPanel.locator('li').textContent(), /Seasons 1 to 3.*31\.2 GB, 9 sharing.*4K/);
        assert.equal(await allPanel.locator('.movie-missing-gaps').textContent(), 'No download found for Season 4.');
        assert.ok(await page.evaluate(() => document.scrollingElement.scrollWidth <= document.scrollingElement.clientWidth + 1),
            'The plan adds no sideways scroll');
        if (capture) await page.screenshot({path: path.join(capture, name + '-all-seasons.png')});
        const get = allPanel.getByRole('button', {name: 'Download', exact: true});
        if (touch) await get.tap(); else { await get.focus(); await page.keyboard.press('Enter'); }
        await allPanel.getByText('Sent', {exact: true}).waitFor();
        await focused('movie-missing-download');
        await press(allPanel.getByRole('button', {name: 'Close', exact: true}));
        await focused('movie-missing-open');
        assert.deepEqual(errors, []);
        console.log(name + ': missing seasons passed');
    } finally { await browser.close(); }
}

runWithFixture(async () => {
    await (await fetch(origin + '/fixture/startup/movies-polish', {method: 'POST', redirect: 'error'})).text();
    try {
        await check('windows-chromium', chromium, {viewport: {width: 1280, height: 800}});
        await check('mac-webkit', webkit, {...devices['Desktop Safari'], viewport: {width: 1100, height: 760}});
        await check('android-chromium', chromium, {...devices['Pixel 7'], viewport: {width: 412, height: 760}}, true);
        await check('iphone-webkit', webkit, {...devices['iPhone 13'], viewport: {width: 390, height: 760}}, true);
    } finally {
        await fetch(origin + '/fixture/startup/none', {method: 'POST', redirect: 'error'});
    }
}).catch(error => { console.error(error); process.exitCode = 1; });
