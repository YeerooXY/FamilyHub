// Playlist shortcuts in the music sidebar (owner, 12 Dec 2026): pinned and recent first, scrolling inside the sidebar,
// covers only when the sidebar is collapsed, arrow keys between rows, hidden on phones.
const assert = require('node:assert/strict');
const path = require('node:path');
const root = path.resolve(__dirname, '..');
const {chromium, webkit, devices} = require(require.resolve('playwright', {paths: [root, path.resolve(root, '../agent-dock')]}));
const {origin, runWithFixture, fixturePage} = require('./music_popup_unification.cjs');
const capture = process.env.MUSIC_CAPTURE;

async function check(name, engine, options, phone) {
    const browser = await engine.launch(engine === chromium ? {ignoreDefaultArgs: ['--hide-scrollbars']} : {});
    try {
        const page = await fixturePage(browser, {...options, colorScheme: 'dark', reducedMotion: 'reduce'});
        const errors = [];
        page.on('pageerror', error => errors.push(error.message));
        await page.goto(origin);
        await page.locator('.startup-screen').waitFor({state: 'detached', timeout: 15000});
        await page.getByRole('button', {name: /^Music/}).first().click();
        const shortcuts = page.getByRole('navigation', {name: 'Your playlists'});
        if (phone) {
            await page.locator('#music-navigation').waitFor();
            assert.equal(await shortcuts.isVisible().catch(() => false), false, name + ' phones keep the bottom row only');
            console.log(name + ': sidebar playlists passed');
            return;
        }
        await shortcuts.waitFor();
        const rows = shortcuts.locator('.sidebar-playlist');
        // The same playlists as the Playlists page, without the hidden album view.
        await page.locator('#music-navigation').getByRole('button', {name: 'Playlists'}).first().click();
        const cards = page.locator('.playlist-collection .playlist-card:not(.playlist-new-card)');
        await cards.first().waitFor();
        const names = (await cards.locator('strong').allTextContents()).sort();
        const shown = (await rows.locator('strong').allTextContents()).sort();
        console.log(name, 'playlists', names.length, 'shortcuts', shown.length);
        assert.deepEqual(shown, names.filter(n => n !== 'Hidden album view'));
        assert.ok(shown.length >= 11, name + ' enough rows to scroll');
        assert.equal(await shortcuts.getByText('Hidden album view').count(), 0);
        const box = await shortcuts.evaluate(node => ({scroll: node.scrollHeight, client: node.clientHeight, overflow: getComputedStyle(node).overflowY}));
        assert.ok(box.scroll > box.client && box.overflow === 'auto', name + ' the list scrolls inside the sidebar');
        assert.equal(await page.evaluate(() => document.scrollingElement.scrollHeight <= innerHeight + 1), true, name + ' the page itself does not scroll');
        if (capture) await page.screenshot({path: path.join(capture, name + '-sidebar.png')});

        const second = (await rows.nth(1).locator('strong').textContent()).trim();
        await rows.nth(1).click();
        await page.locator('#view-title').filter({hasText: second}).waitFor();
        assert.equal(await rows.nth(1).getAttribute('aria-current'), 'page');
        await rows.nth(1).focus();
        await page.keyboard.press('ArrowDown');
        await page.waitForFunction(() => document.activeElement?.id === 'sidebar-playlist-2');
        await page.keyboard.press('End');
        const last = shown.length - 1;
        await page.waitForFunction(id => document.activeElement?.id === id, 'sidebar-playlist-' + last);
        const lastName = (await rows.nth(last).locator('strong').textContent()).trim();
        await page.keyboard.press('Enter');
        await page.locator('#view-title').filter({hasText: lastName}).waitFor();

        await page.evaluate(() => { document.body.dataset.navigation = 'compact'; document.body.style.setProperty('--sidebar-width', '72px'); });
        await page.waitForTimeout(400);
        const text = await rows.first().locator('.sidebar-playlist-text').isVisible();
        assert.equal(text, false, name + ' collapsed sidebar shows covers only');
        assert.ok((await rows.first().getAttribute('title')).length > 0, name + ' the name stays as a tooltip');
        // Collapsed: no sideways overflow and no scrollbar eating the 72 px column; every cover sits inside the sidebar.
        const fit = await shortcuts.evaluate(node => {
            const side = node.closest('.sidebar').getBoundingClientRect();
            return {sideways: node.scrollWidth - node.clientWidth, bar: node.offsetWidth - node.clientWidth,
                inside: [...node.querySelectorAll('.cover')].every(c => { const r = c.getBoundingClientRect(); return r.left >= side.left && r.right <= side.right; }),
                scrolls: node.scrollHeight > node.clientHeight};
        });
        assert.deepEqual(fit, {sideways: 0, bar: 0, inside: true, scrolls: true}, name + ' collapsed list fits');
        if (capture) await page.screenshot({path: path.join(capture, name + '-sidebar-compact.png')});
        assert.deepEqual(errors, []);
        console.log(name + ': sidebar playlists passed');
    } finally { await browser.close(); }
}

runWithFixture(async () => {
    await (await fetch(origin + '/fixture/startup/music-shelves', {method: 'POST', redirect: 'error'})).text();
    try {
        await check('windows-chromium', chromium, {viewport: {width: 1280, height: 800}});
        await check('mac-webkit', webkit, {...devices['Desktop Safari'], viewport: {width: 1100, height: 760}});
        await check('android-chromium', chromium, {...devices['Pixel 7'], viewport: {width: 412, height: 760}}, true);
        await check('iphone-webkit', webkit, {...devices['iPhone 13'], viewport: {width: 390, height: 760}}, true);
    } finally {
        await fetch(origin + '/fixture/startup/default', {method: 'POST', redirect: 'error'});
    }
}).catch(error => { console.error(error); process.exitCode = 1; });
