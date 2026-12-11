// The artist page (11 Dec 2026): opened from search and from a song's menu, checked on the four default profiles.
const assert = require('node:assert/strict');
const path = require('node:path');
const root = path.resolve(__dirname, '..');
const {chromium, webkit, devices} = require(require.resolve('playwright', {paths: [root, path.resolve(root, '../agent-dock')]}));
const origin = process.env.POPUP_URL || 'http://127.0.0.1:38869';

async function check(name, engine, profile) {
    const browser = await engine.launch();
    const page = await browser.newPage({...profile, reducedMotion: 'reduce'});
    page.setDefaultTimeout(10000);
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    const focused = id => page.waitForFunction(id => document.activeElement.id === id, id);
    const shot = async label => {
        if (!process.env.ARTIST_PAGE_CAPTURE) return;
        await page.waitForTimeout(300);
        await page.screenshot({path: path.join(process.env.ARTIST_PAGE_CAPTURE, name + '-' + label + '.png')});
    };
    try {
        if (process.env.ARTIST_PAGE_PHOTO) await page.route('**/fh-art/p?**', route => route.fulfill({path: process.env.ARTIST_PAGE_PHOTO, contentType: 'image/jpeg'}));
        await page.request.post(origin + '/fixture/startup/artist-page');
        await page.goto(origin);
        await page.locator('.hub-card.hub-music').click();
        await page.locator('#music-navigation').getByRole('button', {name: 'Playlists', exact: true}).click();
        await page.locator('.playlist-card').nth(1).click();
        const more = page.locator('.song-row .row-more').first();
        await more.waitFor();
        await more.click();
        await page.waitForFunction(() => document.activeElement.closest('dialog.song-menu'));
        await page.getByRole('button', {name: 'Go to North Atlas', exact: true}).press('Enter');
        await page.locator('.artist-page').waitFor();
        await focused('view-title');
        assert.equal(await page.locator('dialog[open]').count(), 0, 'A menu stayed open over the artist page');
        await page.locator('#artist-popular').waitFor();
        assert.equal(await page.locator('.artist-hero h1').textContent(), 'North Atlas');
        const ranked = page.locator('.is-ranked > li');
        assert.equal(await ranked.count(), 10);
        assert.equal(await ranked.nth(1).locator('.song-text strong').textContent(), 'Cold Tide', 'The upload description shows in the title');
        assert.equal(await page.locator('#artist-library').textContent(), 'More in your library');
        const layout = await page.evaluate(() => ({
            over: document.documentElement.scrollWidth - innerWidth, main: (m => m.scrollWidth - m.clientWidth)(document.getElementById('content')),
            cut: [...document.querySelectorAll('.artist-songs .song-row')].filter(row => row.scrollWidth > row.clientWidth + 1).length,
            play: document.getElementById('play-artist').getBoundingClientRect().width}));
        assert.deepEqual(layout, {over: 0, main: 0, cut: 0, play: 56}, name);
        await page.waitForTimeout(400);
        await shot('artist');
        await page.locator('#artist-more').press('Enter');
        await page.waitForFunction(() => document.querySelectorAll('.is-ranked > li').length === 15);
        await focused('artist-more');
        await page.locator('#content').evaluate(node => node.scrollTo(0, 700));
        await shot('artist-more');
        await page.getByRole('button', {name: 'Make a playlist'}).click();
        await page.locator('#playlist-editor').waitFor();
        await page.waitForFunction(() => document.querySelectorAll('#pe-rows .pe-row').length > 2);
        assert.equal(await page.locator('#pe-name').inputValue(), 'North Atlas');
        await shot('artist-playlist');
        await page.locator('#pe-back').click();
        await page.locator('#pe-discard').click();
        await page.locator('#playlist-editor').waitFor({state: 'detached'});
        assert.deepEqual(errors, []);
        console.log(name + ' passed');
    } catch (error) {
        await page.screenshot({path: path.join(root, '.local', 'artist-' + name + '-failed.png')}).catch(() => {});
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
