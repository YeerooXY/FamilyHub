// Quick play: automatic and customized queues, batches, toggles, header search, playlist and endless queue.
// Runs on PC, Mac, Android and iPhone profiles with extra narrow and TV widths.
const assert = require('node:assert/strict');
const path = require('node:path');
const root = path.resolve(__dirname, '..');
require('node:fs').mkdirSync(path.join(root, '.local'), {recursive: true});
const paths = [root, path.resolve(root, '../agent-dock')];
const {chromium, webkit, devices} = require(require.resolve('playwright', {paths}));
const origin = process.env.QUICKPLAY_ORIGIN || 'http://127.0.0.1:38869';
const strip = ({defaultBrowserType, ...p}) => p;
const screenshot = (name, state) => path.join(root,
    ['pc-1280', 'mac-1440', 'pixel7', 'iphone13'].includes(name) ? 'docs/verification' : '.local',
    `quickplay-v4-${name}-${state}.png`);
(async () => {
    for (const [name, engine, profile] of [['pc-1280', chromium, {viewport: {width: 1280, height: 860}}],
        ['tv-1920', chromium, {viewport: {width: 1920, height: 1080}}],
        ['tv-2000', chromium, {viewport: {width: 2000, height: 1060}}], ['mac-1440', webkit, {viewport: {width: 1440, height: 900}}],
        ['pixel7', chromium, strip(devices['Pixel 7'])], ['iphone13', webkit, strip(devices['iPhone 13'])],
        ['phone-360', chromium, {...strip(devices['Pixel 7']), viewport: {width: 360, height: 800}}]]) {
        const browser = await engine.launch({headless: true});
        try { await checkProfile(browser, name, profile); }
        finally { await browser.close(); }
    }

    async function checkProfile(browser, name, profile) {
        const page = await browser.newPage({...profile, reducedMotion: 'reduce'});
        page.setDefaultTimeout(15000);
        const errors = [];
        page.on('pageerror', e => errors.push(e.message));
        await page.request.post(origin + '/fixture/startup/quick-play');
        await page.goto(origin);
        await page.locator('.hub-card.hub-music').click();
        const open = page.locator('#open-quick-play');
        await open.waitFor();
        await open.click();
        await page.locator('.quick-play').waitFor();
        const phone = profile.viewport.width <= 720;
        const count = page.locator('.qp-queue-head .qp-count').first();
        const play = page.locator('#qp-play');
        const overflow = async label => {
            const extra = await page.evaluate(() => document.documentElement.scrollWidth - innerWidth);
            assert.ok(extra <= 1, `${name}: ${label} scrolls sideways by ${extra}px`);
        };

        // Automatic mode: no genres, no filters, plays at once from the listening history.
        await count.getByText('24 songs').waitFor();
        assert.equal(await page.getByRole('radio', {name: 'From my taste'}).getAttribute('aria-checked'), 'true');
        assert.equal(await page.locator('.qp-genre-strip, #qp-filters').count(), 0);
        assert.equal(await page.getByRole('button', {name: 'More filters'}).count(), 0);
        assert.equal(await page.locator('.qp-options').evaluate(el => el.hasAttribute('inert')), true);
        assert.equal(await play.getAttribute('aria-disabled'), 'false');
        const board = await page.locator('.qp-board').boundingBox();
        assert.ok(board.width >= profile.viewport.width * .9, `${name}: the artist board is only ${board.width}px wide`);
        const rows = await page.locator('.qp-songs li').first().boundingBox();
        assert.ok(rows.width >= Math.min(320, profile.viewport.width * .8));
        await overflow('automatic mode');
        await page.screenshot({path: screenshot(name, 'auto')});

        // The header search belongs to this screen: it searches artists and never leaves it.
        const header = page.getByRole('searchbox', {name: 'Search artists'});
        await header.waitFor();
        await header.fill('zzz');
        await header.press('Enter');
        await page.locator('.quick-play').waitFor();
        assert.equal(await page.getByRole('searchbox', {name: 'Search artists'}).inputValue(), 'zzz');
        await header.press('Escape');
        await page.waitForFunction(() => document.getElementById('q').value === '');
        assert.equal(await page.locator('.quick-play').isVisible(), true);

        // An artist with no saved songs can be found through the song index and picked.
        await page.getByRole('button', {name: 'Add an artist'}).first().click();
        await page.getByRole('searchbox', {name: 'Search artists'}).fill('michael bu');
        await page.getByRole('button', {name: /Michael Bubl/}).first().waitFor({timeout: 8000});
        await page.getByRole('searchbox', {name: 'Search artists'}).press('Escape');
        await page.getByRole('searchbox', {name: 'Search artists'}).fill('');

        // Choosing an artist switches to Customize and moves focus to the chosen artist in the tray.
        await page.getByRole('button', {name: 'Add North Atlas', exact: true}).click();
        await page.getByRole('radio', {name: 'Customize', checked: true}).waitFor();
        const chosen = page.getByRole('button', {name: 'Remove North Atlas', exact: true});
        await chosen.waitFor();
        await page.waitForFunction(() => document.activeElement.id.startsWith('qp-tray-item-'));
        await page.waitForFunction(() => !document.querySelector('.qp-options').hasAttribute('inert'));
        assert.equal(await page.locator('.qp-shelf-items [aria-label="Add North Atlas"]').count(), 0);
        await count.getByText('24 songs').waitFor();

        // Toggles: Only these disables New artists, New songs off disables the odds slider.
        const switches = {};
        for (const label of ['New songs', 'New artists', 'Only these artists']) switches[label] = page.getByRole('switch', {name: label, exact: true});
        const slider = page.getByRole('slider', {name: 'New song odds'});
        assert.equal(await switches['New songs'].getAttribute('aria-checked'), 'true');
        assert.equal(await switches['New artists'].getAttribute('aria-checked'), 'false');
        assert.equal(await slider.isEnabled(), true);
        assert.ok((await switches['Only these artists'].boundingBox()).height >= (profile.viewport.width >= 1920 ? 60 : 44));
        await switches['Only these artists'].click();
        await page.waitForFunction(() => document.querySelector('[role=switch][aria-checked=true] .qp-switch-label')?.textContent === 'Only these artists'
            || [...document.querySelectorAll('[role=switch]')].some(s => s.textContent.trim() === 'Only these artists' && s.getAttribute('aria-checked') === 'true'));
        assert.equal(await switches['New artists'].getAttribute('aria-disabled'), 'true');
        await switches['Only these artists'].click();
        await switches['New songs'].click();
        await count.getByText('16 songs').waitFor();
        assert.equal(await slider.isDisabled(), true);
        assert.equal(await page.locator('#qp-share-note').innerText(), 'New songs are off.');
        await switches['New songs'].click();
        await count.getByText('24 songs').waitFor();
        await slider.press('Home');
        await count.getByText('24 songs').waitFor();

        // Batches: a second batch with its own artists is sent as batches and colours the song avatars.
        await page.getByRole('button', {name: 'Add a batch'}).click();
        await page.getByRole('button', {name: 'Batch 2', pressed: true}).waitFor();
        await page.getByRole('button', {name: 'Add Glass Harbor', exact: true}).click();
        await page.getByRole('button', {name: 'Remove Glass Harbor', exact: true}).waitFor();
        await page.locator('.qp-songs li.has-batch').first().waitFor();
        const sent = JSON.parse((await (await page.request.get(origin + '/fixture/quickplay-requests')).json()).at(-1));
        assert.equal(sent.batches.length, 2);
        assert.deepEqual(sent.batches.map(batch => batch.artists), [['North Atlas'], ['Glass Harbor']]);
        assert.equal(sent.genres, undefined);
        const rings = await page.locator('.qp-batch').evaluateAll(list => list.map(el => getComputedStyle(el).borderTopColor));
        assert.equal(new Set(rings).size, 2);
        await overflow('two batches');
        await page.screenshot({path: screenshot(name, 'batches')});
        await page.getByRole('button', {name: 'Remove batch 2'}).click();
        await page.locator('.qp-batch').nth(1).waitFor({state: 'detached'});

        // Make playlist saves the queue.
        await page.locator('#qp-make-playlist').click();
        await page.waitForFunction(async () => (await (await fetch('/fixture/quickplay-requests')).json()).some(body => body.includes('add_source_ids')));

        // Play starts the queue and the queue keeps filling as it runs low.
        await page.getByRole('radio', {name: 'From my taste'}).click();
        await count.getByText('24 songs').waitFor();
        await page.waitForFunction(() => document.querySelector('#qp-play').getAttribute('aria-disabled') === 'false');
        await play.click();
        
        await page.locator('#now-title').getByText('First Light').waitFor();
        const fed = async () => (await (await page.request.get(origin + '/fixture/quickplay-requests')).json())
            .map(body => JSON.parse(body)).filter(body => Array.isArray(body.exclude) && body.exclude.length >= 24);
        if (!phone) {
            const next = page.getByRole('button', {name: 'Next song'});
            for (let step = 0; step < 16 && (await fed()).length === 0; step++) { await next.click(); await page.waitForTimeout(150); }
            assert.ok((await fed()).length > 0, `${name}: the queue did not ask for more songs`);
        }
        assert.deepEqual(errors, []);
        console.log(name, 'ok');
    }
})().catch(error => { console.error(error); process.exitCode = 1; });
