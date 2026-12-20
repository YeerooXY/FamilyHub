const assert = require('node:assert/strict');
const path = require('node:path');
const root = path.resolve(__dirname, '..');
const {chromium, webkit, devices} = require(require.resolve('playwright', {paths: [root, path.resolve(root, '../agent-dock')]}));
const address = new URL(process.env.POPUP_URL || 'http://127.0.0.1:38869');
assert.ok(['localhost', '127.0.0.1', '[::1]'].includes(address.hostname), 'Use a loopback music fixture');
const origin = address.origin;
const captures = path.join(root, '.local', 'music-1-5-1');
const blockExternal = page => page.route('**/*', route => new URL(route.request().url()).origin === origin
    ? route.continue() : route.abort());

async function check(browser, options, scenario, mobile) {
    // A song tapped in search plays as a radio: same-artist library songs at once, then Deezer's related songs.
    // A shared genre alone never brings another artist in, and there is no separate "Play similar songs" button.
    const page = await browser.newPage({...options, reducedMotion: 'reduce'});
    await blockExternal(page);
    page.setDefaultTimeout(10000);
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    try {
        assert.ok((await page.request.post(origin + '/fixture/startup/similar-' + scenario)).ok());
        await page.goto(origin);
        await page.getByRole('button', {name: /^Music/}).click();
        await page.waitForFunction(() => document.body.dataset.view === 'home');
        if (mobile) await page.getByRole('button', {name: 'Search', exact: true}).first().click();
        const search = page.locator('#q');
        await search.fill('First Light');
        await search.press('Enter');
        const result = page.locator('.song-row').filter({hasText: 'First Light'}).locator('.song-primary').first();
        await result.waitFor();
        await result.click();
        await page.locator('#now-title').getByText('First Light').waitFor();
        assert.equal(await page.locator('#recommend-similar').count(), 0, 'the separate similar-songs button is gone');
        assert.ok((await page.request.post(origin + '/fixture/similar-release')).ok());
        await page.locator('#show-queue').click();
        if (mobile) await page.locator('#player-queue').tap();
        // Phones hide the Queue title and show the now-playing rail instead (shell-3.css), so wait for the screen itself.
        await page.locator('.workspace[data-app-view="Queue"] #content').waitFor();
        const queue = page.locator('main');
        if (scenario === 'preparing') await queue.getByRole('button', {name: 'Play Local Match'}).waitFor();
        if (scenario === 'error') {
            await page.waitForTimeout(1500);
            assert.equal(await queue.getByRole('button', {name: 'Play Online Match'}).count(), 0);
        } else {
            await queue.getByRole('button', {name: 'Play Online Match'}).waitFor();
        }
        assert.equal(await queue.getByText('Unrelated Song').count(), 0, 'a shared genre alone does not join the queue');
        assert.equal(await page.getByText('Similar songs are unavailable').count(), 0, 'a radio failure keeps the queue quietly');
        assert.notEqual(await page.evaluate(() => document.activeElement.tagName), 'BODY');
        assert.deepEqual(errors, []);
    } catch (error) {
        console.error(await page.evaluate(() => ({view: document.body.dataset.view, focus: document.activeElement?.id})));
        throw error;
    } finally {
        await page.close();
    }
}

// A radio goes on for ever: when few songs are left, the songs it brought in are asked about next. Choosing a song far down
// its queue keeps it going, and another list ends it.
async function checkEndless(browser, options) {
    const page = await browser.newPage({...options, reducedMotion: 'reduce'});
    await blockExternal(page);
    page.setDefaultTimeout(10000);
    const seeds = async () => (await page.request.get(origin + '/fixture/similar-seeds')).json();
    const until = async (done, what) => {
        for (let i = 0; i < 60; i++) { if (await done()) return; await page.waitForTimeout(250); }
        assert.fail(`${what}: asked about ${await seeds()}`);
    };
    try {
        assert.ok((await page.request.post(origin + '/fixture/startup/similar-endless')).ok());
        assert.ok((await page.request.post(origin + '/fixture/similar-release')).ok());
        await page.goto(origin);
        await page.getByRole('button', {name: /^Music/}).click();
        await page.waitForFunction(() => document.body.dataset.view === 'home');
        await page.locator('#q').fill('First Light');
        await page.locator('#q').press('Enter');
        await page.locator('.song-row').filter({hasText: 'First Light'}).locator('.song-primary').first().click();
        await page.locator('#now-title').getByText('First Light').waitFor();
        await until(async () => (await seeds()).length >= 2, 'the radio filled its queue');
        await page.locator('#show-queue').click();
        await page.locator('.workspace[data-app-view="Queue"] #content').waitFor();
        const rows = page.locator('main .song-primary[aria-label^="Play Endless"]');
        for (let jump = 0; jump < 4; jump++) {
            const before = (await seeds()).length;
            const last = Math.max(...await rows.evaluateAll(nodes => nodes.map(node => Number(node.getAttribute('aria-label').match(/\d+/)[0]))));
            await page.getByRole('button', {name: 'Play Endless ' + last, exact: true}).click();
            await page.locator('#now-title').getByText('Endless ' + last, {exact: true}).waitFor();
            await until(async () => (await seeds()).length > before, `the radio went on from song ${last}`);
            await page.getByRole('button', {name: 'Play Endless ' + (last + 1), exact: true}).waitFor();
        }
        const asked = await seeds();
        assert.equal(new Set(asked).size, asked.length, 'an artist was asked about twice: ' + asked);
        await page.getByRole('button', {name: /^Home$/}).first().click();
        await page.getByRole('button', {name: /^(Play|Shuffle) /}).first().waitFor();
        await page.locator('#q').fill('City Lights');
        assert.ok((await page.request.post(origin + '/fixture/startup/similar-empty')).ok());
        assert.ok((await page.request.post(origin + '/fixture/similar-release')).ok());
        await page.locator('#q').press('Enter');
        await page.locator('.song-row').filter({hasText: 'City Lights'}).locator('.song-primary').first().click();
        await page.locator('#now-title').getByText('City Lights').waitFor();
        await page.locator('#show-queue').click();
        await page.locator('.workspace[data-app-view="Queue"] #content').waitFor();
        await page.waitForTimeout(1500);
        assert.equal(await rows.count(), 0, 'the old radio added songs to another list');
    } catch (error) {
        console.error(await seeds(), await page.locator('main .song-primary').evaluateAll(nodes => nodes.map(node => node.getAttribute('aria-label'))));
        throw error;
    } finally {
        await page.close();
    }
}

async function checkPlaylist(browser, options, width, profile) {
    const page = await browser.newPage({...options, reducedMotion: 'reduce'});
    await blockExternal(page);
    page.setDefaultTimeout(10000);
    try {
        assert.ok((await page.request.post(origin + '/fixture/startup/playlist-follow')).ok());
        await page.goto(origin);
        await page.getByRole('button', {name: /^Music/}).click();
        await page.getByRole('button', {name: 'Playlists', exact: true}).first().click();
        const tools = page.locator('.playlist-tools');
        await tools.waitFor();
        const layout = await tools.evaluate(node => {
            const filters = node.querySelector('.playlist-filters');
            const search = node.querySelector('.playlist-search').getBoundingClientRect();
            const sort = node.querySelector('#playlist-sort').getBoundingClientRect();
            return {
                overflow: Math.max(document.documentElement.scrollWidth - innerWidth, node.scrollWidth - node.clientWidth),
                singleFilterRow: new Set([...filters.children].map(pill => pill.offsetTop)).size === 1,
                sameRow: Math.abs(search.top + search.height / 2 - sort.top - sort.height / 2) < 2
            };
        });
        assert.ok(layout.overflow <= 1 && layout.singleFilterRow && layout.sameRow, JSON.stringify({width, ...layout}));
        await page.screenshot({path: path.join(captures, `${profile}-${width}-playlists.png`)});
        await page.keyboard.press('Tab');
        await page.locator('#playlist-sort').focus();
        assert.equal(await page.locator('#playlist-sort').evaluate(node => node.matches(':focus-visible')), true);
        await page.keyboard.press('Space');
        await page.getByRole('dialog', { name: 'Sort playlists' }).waitFor();
        await page.keyboard.press('Escape');
        await page.waitForFunction(() => document.activeElement.id === 'playlist-sort');
        await page.locator('[data-playlist-key="fixture:mix0"]').click();
        const download = page.locator('#keep-playlist');
        await page.getByRole('button', {name: 'Pause download', exact: true}).waitFor();
        assert.equal(await download.evaluate(node => node.getAttribute('title') ?? node.dataset.tooltip), 'Pause download');
        assert.equal(await download.locator('.download-arc').evaluate(node => getComputedStyle(node).animationName), 'none');
        assert.equal(await download.locator('.download-arc').evaluate(node => getComputedStyle(node).transitionDuration), '0s');
        assert.equal(await page.locator('#transfer-progress-action').count(), 0);
        await page.keyboard.press('Tab');
        await download.focus();
        await page.keyboard.press('Space');
        await page.getByRole('button', {name: 'Resume download', exact: true}).waitFor();
        assert.equal(await download.evaluate(node => node.getAttribute('title') ?? node.dataset.tooltip), 'Resume download');
        assert.equal(await download.evaluate(node => node === document.activeElement), true);
        await page.screenshot({path: path.join(captures, `${profile}-${width}-paused.png`)});
        await page.keyboard.press('Enter');
        await page.getByRole('button', {name: 'Pause download', exact: true}).waitFor();
        assert.equal(await download.evaluate(node => node === document.activeElement), true);
        await page.locator('#play-playlist').click();
        await page.locator('#now-title').getByText('First Light').waitFor();
        // The queue sheet is a desktop surface here; phones open the expanded player first and are covered by the Home check below.
        if (width > 720) {
            await page.locator('#show-queue').click();
            // The song opens the expanded player; its queue button opens the Queue screen.
            await page.locator('.workspace[data-app-view="Queue"] #content').waitFor({timeout: 2500}).catch(async () => {
                await page.locator('#player-queue').click();
                await page.locator('.workspace[data-app-view="Queue"] #content').waitFor();
            });
        }
        assert.equal(await page.getByRole('button', {name: 'Play Second Track'}).count(), 0);
        assert.ok((await page.request.post(origin + '/fixture/playlist-step/1')).ok());
        await page.getByRole('button', {name: 'Play Second Track'}).waitFor();
        assert.ok((await page.request.post(origin + '/fixture/playlist-step/2')).ok());
        await page.getByRole('button', {name: 'Play Third Track'}).waitFor();
        assert.deepEqual(await page.locator('main .song-primary').evaluateAll(rows => rows.map(row => row.getAttribute('aria-label')).slice(-2)),
            ['Play Second Track', 'Play Third Track']);
    } finally {
        await page.close();
    }
}

async function checkHome(browser, options, width, profile) {
    const page = await browser.newPage({...options, reducedMotion: 'reduce'});
    await blockExternal(page);
    page.setDefaultTimeout(15000);
    try {
        assert.ok((await page.request.post(origin + '/fixture/startup/home-151')).ok());
        await page.goto(origin);
        await page.getByRole('button', {name: /^Music/}).click();
        const daily = page.getByRole('button', {name: 'Play Daily mix', exact: true});
        await daily.waitFor();
        for (const mix of ['Recently added mix', 'Morning mix', 'Jazz mix'])
            assert.equal(await page.getByRole('button', {name: 'Play ' + mix, exact: true}).count(), 1);
        const open = page.getByRole('button', {name: 'Open Evening Signals by North Atlas', exact: true});
        const opener = await open.getAttribute('id');
        const tile = await open.boundingBox();
        assert.ok(tile.width <= 248);
        assert.equal(await daily.evaluate(node => getComputedStyle(node).transitionDuration), '0s');
        assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
        await page.screenshot({path: path.join(captures, `${profile}-${width}-home.png`)});
        await daily.click();
        await page.locator('#now-title').getByText('City Lights').waitFor();
        assert.notEqual(await page.evaluate(() => document.activeElement.tagName), 'BODY');

        if (options.hasTouch) await open.tap();
        else { await open.focus(); await page.keyboard.press('Enter'); }
        const retry = page.getByRole('button', {name: 'Retry album', exact: true});
        await retry.waitFor();
        await page.waitForFunction(() => document.activeElement.id === 'view-title');
        assert.equal(await page.getByRole('button', {name: 'Play library songs', exact: true}).count(), 1);
        await retry.focus();
        await page.keyboard.press('Space');
        await page.getByText('3 of 4 in your library', {exact: true}).waitFor();
        await page.waitForFunction(() => document.activeElement.id === 'view-title');
        const missing = page.locator('[data-recording-id="deezer:42"]');
        await missing.getByText('Missing from library', {exact: true}).waitFor();
        assert.ok(await missing.getByRole('button', {name: 'Play Album Finale', exact: true}).getAttribute('aria-describedby'));
        assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
        await page.screenshot({path: path.join(captures, `${profile}-${width}-album.png`)});

        const play = page.getByRole('button', {name: 'Play album', exact: true});
        await play.focus();
        await page.keyboard.press('Enter');
        await page.locator('#now-title').getByText('First Light').waitFor();
        assert.equal(await page.evaluate(() => document.activeElement.id), 'play-album');
        assert.ok((await page.request.post(origin + '/fixture/playlist-step/1')).ok());
        await page.getByText('4 of 4 in your library', {exact: true}).waitFor();
        assert.equal(await missing.count(), 0);
        await page.locator('.playlist-back').filter({hasText: 'Home'}).click();
        await page.waitForFunction(id => document.activeElement.id === id, opener);
        await page.locator('#show-queue').click();
        const queueHeading = page.locator('.workspace[data-app-view="Queue"] #content');
        await queueHeading.waitFor({timeout: 2500}).catch(async () => {
            if (await page.locator('#player-queue').isVisible()) await page.locator('#player-queue').click();
            else await page.locator('#show-queue').click();
        });
        // Phones hide the Queue title and show the now-playing rail instead (shell-3.css), so wait for the screen itself.
        await page.locator('.workspace[data-app-view="Queue"] #content').waitFor();
        await page.getByRole('button', {name: 'Play Album Finale', exact: true}).waitFor();
        assert.equal(await page.locator('main .song-primary').last().getAttribute('aria-label'), 'Play Album Finale');

    } finally {
        await page.close();
    }
}

(async () => {
    const desktop = await chromium.launch();
    try {
        for (const scenario of ['success', 'preparing', 'error']) {
            await check(desktop, {viewport: {width: 1280, height: 900}}, scenario, false);
            console.log('Desktop Chromium', scenario);
        }
        await checkEndless(desktop, {viewport: {width: 1280, height: 900}});
        console.log('Desktop Chromium endless radio');
        await checkPlaylist(desktop, {viewport: {width: 1280, height: 900}}, 1280, 'windows-chromium');
        await checkPlaylist(desktop, {...devices['Pixel 7'], viewport: {width: 320, height: 760}}, 320, 'android-chromium');
        await checkHome(desktop, {viewport: {width: 1280, height: 900}}, 1280, 'windows-chromium');
        await checkHome(desktop, {viewport: {width: 2000, height: 1060}}, 2000, 'windows-chromium');
        await checkHome(desktop, {...devices['Pixel 7'], viewport: {width: 320, height: 760}}, 320, 'android-chromium');
    } finally {
        await desktop.close();
    }
    const phone = await webkit.launch();
    try {
        await check(phone, devices['iPhone 13'], 'preparing', true);
        console.log('iPhone WebKit profile', 'preparing');
        await checkPlaylist(phone, {...devices['iPhone 13'], viewport: {width: 390, height: 844}}, 390, 'iphone-webkit');
        for (const width of [768, 2000]) await checkPlaylist(phone, {viewport: {width, height: 900}}, width, 'mac-webkit');
        await checkHome(phone, {viewport: {width: 768, height: 900}}, 768, 'mac-webkit');
        await checkHome(phone, {...devices['iPhone 13'], viewport: {width: 390, height: 844}}, 390, 'iphone-webkit');
    } finally {
        await phone.close();
    }
})().catch(error => {
    console.error(error);
    process.exitCode = 1;
});
