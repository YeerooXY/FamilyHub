// Playlists found on other sites (11 Dec 2026): the search shelf, the playlist's page and saving it, on the four default profiles.
const assert = require('node:assert/strict');
const path = require('node:path');
const root = path.resolve(__dirname, '..');
const {chromium, webkit, devices} = require(require.resolve('playwright', {paths: [root, path.resolve(root, '../agent-dock')]}));
const origin = process.env.POPUP_URL || 'http://127.0.0.1:38869';

async function check(name, engine, profile) {
    const browser = await engine.launch();
    const page = await browser.newPage({...profile, reducedMotion: 'reduce'});
    page.setDefaultTimeout(10000);
    const phone = page.viewportSize().width <= 720;
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    const focused = id => page.waitForFunction(id => document.activeElement.id === id, id);
    const shot = async label => {
        if (!process.env.ONLINE_PLAYLISTS_CAPTURE) return;
        await page.waitForTimeout(300);
        await page.screenshot({path: path.join(process.env.ONLINE_PLAYLISTS_CAPTURE, name + '-' + label + '.png')});
    };
    try {
        if (process.env.ONLINE_PLAYLISTS_PHOTO) await page.route('**/fh-art/p?**', route => route.fulfill({path: process.env.ONLINE_PLAYLISTS_PHOTO, contentType: 'image/jpeg'}));
        await page.request.post(origin + '/fixture/startup/artist-page');
        await page.goto(origin);
        await page.locator('.hub-card.hub-music').click();
        await page.waitForFunction(() => document.body.dataset.view === 'home');
        await page.waitForTimeout(500);
        if (phone) await page.getByRole('button', {name: 'Search', exact: true}).first().click();
        const search = page.locator('#q');
        for (let attempt = 0; attempt < 5; attempt++) {
            await search.fill('winter songs');
            await page.waitForTimeout(400);
            if (await search.inputValue() === 'winter songs') break;
        }
        assert.equal(await page.locator('.online-playlists').count(), 0, 'Playlists were searched before Enter');
        await search.press('Enter');
        const cards = page.locator('#online-playlists-shelf .online-card');
        await cards.first().waitFor();
        assert.equal(await cards.count(), 12);
        // The sites take turns.
        assert.match(await cards.nth(0).textContent(), /Spotify, by June Echo/);
        assert.match(await cards.nth(1).textContent(), /Deezer, 45 songs/);
        assert.match(await cards.nth(2).textContent(), /YouTube/);
        assert.notEqual(await page.evaluate(() => document.activeElement.tagName), 'BODY');
        const fits = async label => assert.deepEqual(await page.evaluate(() => ({page: document.documentElement.scrollWidth - innerWidth,
            main: (m => m.scrollWidth - m.clientWidth)(document.getElementById('content'))})), {page: 0, main: 0}, name + ' ' + label);
        // Albums the library lacks come from the album search, above the playlists (16 Dec 2026).
        const albums = page.locator('#online-albums-shelf .online-card');
        await albums.first().waitFor();
        assert.equal(await albums.count(), 2);
        assert.match(await albums.nth(0).textContent(), /Winter Album\s+June Echo, 11 songs/);
        assert.ok(await page.evaluate(() => {
            const shelves = [...document.querySelectorAll('.online-albums, .online-playlists')];
            return shelves.length === 2 && shelves[0].classList.contains('online-albums');
        }), 'Albums shelf is not above the playlists');
        await fits('search');
        await shot('online-search');
        await cards.nth(0).press('Enter');
        await page.locator('.online-page .song-row').first().waitFor();
        await focused('view-title');
        assert.match(await page.locator('.online-hero').textContent(), /30 songs, 1 in your library/);
        await fits('playlist');
        await page.waitForTimeout(400);
        await shot('online-playlist');
        await page.locator('#save-online').press('Enter');
        await page.locator('#playlist-editor').waitFor();
        assert.equal(await page.locator('#pe-name').inputValue(), 'Winter Songs 1');
        assert.match(await page.locator('#pe-link').inputValue(), /open\.spotify\.com/);
        await page.waitForTimeout(400);
        await shot('online-save');
        await page.locator('#pe-back').click();
        await page.locator('#pe-discard').click();
        await page.locator('#playlist-editor').waitFor({state: 'detached'});
        await page.locator('.playlist-source').first().waitFor();
        await page.waitForTimeout(400);
        await shot('online-source');
        assert.deepEqual(errors, []);
        console.log(name + ' passed');
    } catch (error) {
        await page.screenshot({path: path.join(root, '.local', 'online-' + name + '-failed.png')}).catch(() => {});
        throw error;
    } finally {
        await browser.close();
    }
}

(async () => {
    await check('pc', chromium, {viewport: {width: 1440, height: 810}});
    await check('mac', webkit, {...devices['Desktop Safari'], viewport: {width: 1280, height: 720}});
    await check('android', chromium, {...devices['Pixel 7'], viewport: {width: 390, height: 760}});
    await check('iphone', webkit, {...devices['iPhone 14'], viewport: {width: 390, height: 760}});
})().catch(error => { console.error(error); process.exitCode = 1; });
