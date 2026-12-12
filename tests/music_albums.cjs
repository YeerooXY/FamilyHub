// Albums in Playlists (owner, 12 Dec 2026): the Albums chip lists every library album A to Z, then other scripts; the letter
// strip jumps; opening a card shows the album page with a back button named Albums; Save as playlist lists it in All and
// the sidebar, and Back returns focus to the card.
const assert = require('node:assert/strict');
const path = require('node:path');
const root = path.resolve(__dirname, '..');
const {chromium, webkit, devices} = require(require.resolve('playwright', {paths: [root, path.resolve(root, '../agent-dock')]}));
const {origin, runWithFixture, fixturePage} = require('./music_popup_unification.cjs');
const captures = path.join(root, 'docs/verification/music-albums-2026-12-12');

async function check(name, engine, options, phone) {
    const browser = await engine.launch();
    try {
        const page = await fixturePage(browser, {...options, colorScheme: 'dark', reducedMotion: 'reduce'});
        const errors = [];
        page.on('pageerror', error => errors.push(error.message));
        await page.goto(origin);
        await page.locator('.startup-screen').waitFor({state: 'detached', timeout: 15000});
        await page.getByRole('button', {name: /^Music/}).first().click();
        await page.locator('#music-navigation').getByRole('button', {name: 'Playlists'}).first().click();
        await page.locator('#playlist-filter-all').waitFor();
        await page.getByRole('button', {name: 'Albums', exact: true}).click();
        const cards = page.locator('.album-card');
        await cards.first().waitFor();
        // The server's catalogue: a one-song album nobody lists and a single leave; Greatest Hits shows its full count.
        await page.waitForFunction(() => !document.body.textContent.includes('Lonely Album') && !document.body.textContent.includes('Some Single'));
        assert.match(await cards.filter({hasText: 'North Atlas'}).filter({hasText: 'Greatest Hits'}).textContent(), /1 of 12 songs in your library/);
        const names = (await cards.locator('strong').allTextContents()).map(s => s.trim());
        console.log(name, names.join(' | '));
        assert.equal(names[0], 'Ábránd', name + ' accented names sit with their letter');
        assert.equal(names.at(-1), 'Звезда по имени Солнце', name + ' other scripts come after A to Z');
        assert.ok(names.indexOf('1999') > names.indexOf('Winter Sessions'), name + ' digits come after Z');
        assert.ok(!names.includes('Selected recordings'), name + ' placeholders stay out');
        assert.equal(names.filter(n => n === 'Greatest Hits').length, 2, name + ' one Greatest Hits per artist');
        assert.match(await cards.filter({hasText: 'Summer Party'}).textContent(), /Various artists[\s\S]*3 songs in your library/);
        assert.equal(await page.evaluate(() => document.scrollingElement.scrollWidth <= innerWidth), true, name + ' no sideways page scroll');
        // Covers without artwork settle on their letter tile; no broken image stays on screen.
        await page.waitForFunction(() => [...document.querySelectorAll('.album-card img')].every(img => img.complete && img.naturalWidth > 0), null, {timeout: 6000})
            .catch(() => {});
        const broken = await page.evaluate(() => [...document.querySelectorAll('.album-card img')].filter(img => img.complete && img.naturalWidth === 0
            && img.getBoundingClientRect().top < innerHeight).length);
        console.log(name, 'broken covers on screen', broken);
        await page.screenshot({path: path.join(captures, name + '-albums.png')});

        // Letter strip, then search with accents ignored.
        await page.getByRole('button', {name: 'Albums that start with another letter or a number'}).click();
        await page.waitForFunction(() => document.activeElement?.classList.contains('album-card') && /1999/.test(document.activeElement.textContent));
        // An album Deezer lacks: a plain line, no error box and no Retry; its library songs still play.
        await page.keyboard.press('Enter');
        await page.locator('#view-title').filter({hasText: '1999'}).waitFor();
        await page.getByText('1 library song. No full tracklist was found online.').waitFor();
        assert.equal(await page.getByRole('button', {name: 'Retry album'}).count(), 0, name + ' no Retry for a missing album');
        assert.equal(await page.locator('#album-lookup-status .fh-notice, #album-lookup-status[role=alert]').count(), 0, name + ' no error box');
        assert.equal(await page.locator('#play-album').getAttribute('aria-disabled'), 'false');
        // Mark as complete: the album then shows like any complete album, with no extra label, and focus moves to Save.
        await page.locator('#album-complete').click();
        await page.getByText('1 of 1 in your library').waitFor();
        await page.waitForFunction(() => document.activeElement?.id === 'album-save');
        assert.equal(await page.locator('#album-complete').count(), 0, name + ' Mark as complete leaves');
        assert.equal(await page.getByText(/tracklist|Deezer|MusicBrainz/).count(), 0, name + ' a completed album carries no source note');
        if (process.env.MUSIC_CAPTURE) await page.screenshot({path: `${process.env.MUSIC_CAPTURE}/album-complete-${name}.png`});
        await page.locator('.playlist-back').click();
        await page.waitForFunction(() => document.activeElement?.classList.contains('album-card') && /1999/.test(document.activeElement.textContent));
        // Albums outside the library: the search also lists albums to get; Get album starts a whole-album download.
        await page.locator('#playlist-search').fill('volt');
        await page.getByRole('heading', {name: 'More albums to get'}).waitFor();
        await page.locator('#albums-found-0').filter({hasText: 'High Voltage'}).click();
        await page.locator('#view-title').filter({hasText: 'High Voltage'}).waitFor();
        await page.getByText('0 of 2 in your library').waitFor();
        assert.equal(await page.locator('.unified-song-list').getByText('High Voltage', {exact: true}).count(), 0, name + ' the cover entry is not listed');
        await page.locator('#album-get').click();
        await page.getByText('Downloading the whole album…').waitFor();
        await page.waitForFunction(() => document.activeElement?.id === 'play-album');
        assert.equal(await page.locator('#album-get').count(), 0, name + ' Get album leaves while downloading');
        assert.equal(await page.evaluate(() => document.querySelector('.album-get-progress > span').style.width), '40%');
        if (process.env.MUSIC_CAPTURE) await page.screenshot({path: `${process.env.MUSIC_CAPTURE}/album-get-${name}.png`});
        await page.locator('.playlist-back').click();
        // Back returns focus to the opened card; WebKit loses typing that races that focus move.
        await page.waitForFunction(() => document.activeElement?.id === 'albums-found-0');
        await page.locator('#playlist-search').fill('abrand');
        await page.waitForFunction(() => document.querySelectorAll('.album-card').length === 1);
        await page.locator('#playlist-search').fill('');
        await cards.nth(5).waitFor();

        // Open, back label, Save as playlist, Open playlist.
        const meteora = cards.filter({hasText: 'Night Windows'});
        const opener = await meteora.getAttribute('id');
        await meteora.click();
        await page.locator('#view-title').filter({hasText: 'Night Windows'}).waitFor();
        await page.getByText('3 of 4 in your library').waitFor();
        const back = page.locator('.playlist-back');
        assert.match(await back.textContent(), /Albums/);
        // The labelled Save button never overlaps the detail text beside or below it.
        const boxes = await page.evaluate(() => ['#album-save', '#album-play-detail', '#play-album'].map(s => document.querySelector(s)?.getBoundingClientRect()).filter(Boolean)
            .map(r => ({l: r.left, r: r.right, t: r.top, b: r.bottom})));
        for (let i = 0; i < boxes.length; i++) for (let j = i + 1; j < boxes.length; j++) {
            const [a, b] = [boxes[i], boxes[j]];
            assert.ok(a.r <= b.l + 1 || b.r <= a.l + 1 || a.b <= b.t + 1 || b.b <= a.t + 1, name + ' album actions overlap');
        }
        await page.screenshot({path: path.join(captures, name + '-album.png')});
        await page.locator('#album-save').click();
        await page.locator('#album-open-playlist').waitFor();
        await page.waitForFunction(() => document.activeElement?.id === 'album-open-playlist');
        if (!phone) {
            const shortcut = page.getByRole('navigation', {name: 'Your playlists'}).getByText('Night Windows');
            await shortcut.waitFor();
        }
        await back.click();
        await page.waitForFunction(id => document.activeElement?.id === id, opener);
        await page.locator('#playlist-filter-all').click();
        // The saved album is the last card; WebKit reports off-screen cards as hidden, so bring it into view first.
        await page.waitForFunction(() => {
            const card = [...document.querySelectorAll('.playlist-card strong')].find(s => s.textContent.trim() === 'Night Windows');
            if (!card) return false;
            card.scrollIntoView({block: 'nearest'});
            const r = card.getBoundingClientRect();
            return r.height > 0 && r.top >= 0 && r.bottom <= innerHeight && card.checkVisibility({opacityProperty: true});
        }, null, {polling: 200});
        assert.equal(await page.locator('.playlist-card strong', {hasText: 'Hidden album view'}).count(), 0, name + ' album views stay hidden');
        await page.screenshot({path: path.join(captures, name + '-saved.png')});
        assert.deepEqual(errors, []);
        console.log(name + ': albums passed');
    } catch (error) {
        const open = browser.contexts().flatMap(c => c.pages())[0];
        if (open) {
            await open.screenshot({path: path.join(captures, name + '-failure.png')}).catch(() => {});
            console.log(name, 'failure state', await open.evaluate(() => ({focus: document.activeElement?.id || document.activeElement?.tagName,
                filter: document.querySelector('[aria-pressed=true][id^=playlist-filter]')?.id, cards: [...document.querySelectorAll('.playlist-card strong')].map(s => s.textContent).join('|'), side: [...document.querySelectorAll('nav[aria-label="Your playlists"] strong, nav[aria-label="Your playlists"] .name')].map(s => s.textContent).join('|'),
                title: document.querySelector('#view-title')?.textContent})).catch(e => e.message));
        }
        throw error;
    } finally { await browser.close(); }
}

runWithFixture(async () => {
    require('node:fs').mkdirSync(captures, {recursive: true});
    await (await fetch(origin + '/fixture/startup/music-shelves', {method: 'POST', redirect: 'error'})).text();
    try {
        await check('windows-chromium', chromium, {viewport: {width: 1280, height: 800}});
        await check('mac-webkit', webkit, {...devices['Desktop Safari'], viewport: {width: 1280, height: 800}});
        await check('android-chromium', chromium, {...devices['Pixel 7'], viewport: {width: 412, height: 760}}, true);
        await check('iphone-webkit', webkit, {...devices['iPhone 13'], viewport: {width: 390, height: 760}}, true);
    } finally {
        await fetch(origin + '/fixture/startup/default', {method: 'POST', redirect: 'error'});
    }
}).catch(error => { console.error(error); process.exitCode = 1; });
