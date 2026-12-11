// Searching an artist offers an artist mix (only their songs); searching an album offers the album.
const assert = require('node:assert/strict');
const path = require('node:path');
const root = path.resolve(__dirname, '..');
const {chromium, webkit, devices} = require(require.resolve('playwright', {paths: [root, path.resolve(root, '../agent-dock')]}));
const address = new URL(process.env.POPUP_URL || 'http://127.0.0.1:38869');
assert.ok(['localhost', '127.0.0.1', '[::1]'].includes(address.hostname), 'Use a loopback music fixture');
const origin = address.origin;
const blockExternal = page => page.route('**/*', route => new URL(route.request().url()).origin === origin
    ? route.continue() : route.abort());

async function check(browser, options, profile, mobile) {
    const page = await browser.newPage({...options, reducedMotion: 'reduce'});
    await blockExternal(page);
    page.setDefaultTimeout(10000);
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    try {
        await page.goto(origin);
        await page.getByRole('button', {name: /^Music/}).click();
        await page.waitForFunction(() => document.body.dataset.view === 'home');
        if (mobile) await page.getByRole('button', {name: 'Search', exact: true}).first().click();
        const search = page.locator('#q');
        // A fill that lands while the screen redraws can be dropped by the fixture's connection, so it is repeated.
        const searchFor = async text => {
            for (let attempt = 0; attempt < 5; attempt++) {
                await search.fill(text);
                await page.waitForTimeout(400);
                if (await search.inputValue() === text) break;
            }
            await search.press('Enter');
        };
        const matches = page.getByRole('region', {name: 'Top matches'});

        // Artist: the card opens the artist, and its play button plays only their songs.
        await searchFor('north atlas');
        const mix = matches.getByRole('button', {name: 'Play North Atlas mix'});
        await mix.waitFor();
        const artist = matches.getByRole('button', {name: 'Open artist North Atlas'});
        assert.match(await artist.textContent(), /Artist, 6 songs in your library/, profile);
        const box = await artist.boundingBox();
        assert.ok(box.height >= 44 && (await mix.boundingBox()).width >= 40 && box.width >= 200, profile + ': the card is a comfortable target');
        assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth), true, profile + ': no sideways scroll');
        await mix.click();
        await page.locator('#now-artist').getByText('North Atlas').waitFor();
        await page.getByRole('button', {name: 'Next song'}).click();
        await page.locator('#now-artist').getByText('North Atlas').waitFor();
        // Releases that are not in the library join the queue behind the library songs.
        await page.locator('#show-queue').click();
        if (mobile) await page.locator('#player-queue').tap();
        // Phones hide the Queue title and show the now-playing rail instead (shell-3.css), so wait for the screen itself.
        await page.locator('.workspace[data-app-view="Queue"] #content').waitFor();
        await page.locator('main').getByRole('button', {name: 'Play Online Release'}).waitFor();
        if (mobile) await page.getByRole('button', {name: 'Search', exact: true}).first().click();

        // Album: the card opens the album, and its play button starts it.
        await searchFor('evening signals');
        const open = matches.getByRole('button', {name: 'Open album Evening Signals by North Atlas'});
        await open.waitFor();
        assert.match(await open.textContent(), /Album by North Atlas, 3 songs/, profile);
        assert.equal(await matches.getByRole('button', {name: /^Play North Atlas mix/}).count(), 0, profile + ': an album search offers no artist mix');
        // The fixture has no audio, so playback moves on quickly: record every title the bar shows instead of checking one moment.
        await page.evaluate(() => {
            window.__titles = new Set();
            const note = () => { const text = document.querySelector('#now-title')?.textContent?.trim(); if (text) window.__titles.add(text); };
            new MutationObserver(note).observe(document.body, {childList: true, subtree: true, characterData: true});
            note();
        });
        await matches.getByRole('button', {name: 'Play album Evening Signals'}).click();
        await page.waitForFunction(() => window.__titles.has('First Light'), null, {timeout: 10000});
        await open.click();
        await page.waitForFunction(() => document.body.dataset.view === 'album');

        // No match: no card.
        if (mobile) await page.getByRole('button', {name: 'Search', exact: true}).first().click();
        await searchFor('zzzz nothing');
        await page.getByRole('region', {name: 'Top matches'}).waitFor({state: 'detached'});
        assert.equal(await page.getByRole('region', {name: 'Top matches'}).count(), 0, profile + ': no card without a match');
        assert.notEqual(await page.evaluate(() => document.activeElement.tagName), 'BODY', profile);
        assert.deepEqual(errors, [], profile);
    } catch (error) {
        await page.screenshot({path: path.join(root, '.local', 'matches-failed.png')}).catch(() => {});
        throw new Error(profile + ': ' + error.message, {cause: error});
    } finally {
        await page.close();
    }
}

(async () => {
    for (const [engine, runs] of [
        [chromium, [['windows-chromium', {viewport: {width: 1280, height: 800}}, false], ['android-chrome', devices['Pixel 7'], true]]],
        [webkit, [['mac-safari', {viewport: {width: 1280, height: 800}}, false], ['iphone-safari', devices['iPhone 13'], true]]]
    ]) {
        const browser = await engine.launch();
        try { for (const [profile, options, mobile] of runs) await check(browser, options, profile, mobile); }
        finally { await browser.close(); }
    }
    console.log('Search offers an artist mix and a playable album in four browser profiles (emulated).');
})().catch(error => { console.error(error); process.exit(1); });
