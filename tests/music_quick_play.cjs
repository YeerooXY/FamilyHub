// Quick play from Home on PC, Mac, Android and iPhone, with extra narrow and TV widths.
const assert = require('node:assert/strict');
const path = require('node:path');
const root = path.resolve(__dirname, '..');
require('node:fs').mkdirSync(path.join(root, '.local'), {recursive: true});
const paths = [root, path.resolve(root, '../agent-dock')];
const {chromium, webkit, devices} = require(require.resolve('playwright', {paths}));
const origin = 'http://127.0.0.1:38869';
const strip = ({defaultBrowserType, ...p}) => p;
const screenshot = (name, state) => path.join(root,
    ['pc-1280', 'mac-1440', 'pixel7', 'iphone13'].includes(name) ? 'docs/verification' : '.local',
    `quickplay-round2-${name}-${state}.png`);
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
        const preview = page.locator('.qp-preview .qp-songs');
        const phone = profile.viewport.width <= 720;
        const play = page.locator('#qp-play');
        const add = page.getByRole('button', {name:'Add an artist', exact:true});
        const newSongs = page.getByRole('slider', {name:'New songs'});
        const genres = page.locator('.qp-genre-strip');
        const genreChoice = genres.getByRole('button', {name:'Rock', exact:true});
        await genreChoice.waitFor();
        await add.waitFor();
        assert.ok((await genres.boundingBox()).y < (await page.locator('.qp-artists').boundingBox()).y);
        assert.equal(await page.locator('.qp-artists [aria-pressed=true]').count(), 0);
        assert.equal(await play.getAttribute('aria-disabled'), 'true');
        assert.equal(await newSongs.isDisabled(), true);
        assert.equal(await page.locator('#qp-selection-hint').innerText(), 'Choose an artist or genre to play.');
        assert.equal(await preview.count(), 0);
        assert.equal(await page.locator('.quick-play input[type=range]').count(), 1);
        assert.equal(await page.locator('.qp-share-star svg').count(), 1);
        assert.equal(await page.locator('.qp-controls output, .qp-controls [role=switch]').count(), 0);
        assert.equal(await page.locator('#view-title').evaluate(el => el.getBoundingClientRect().height), 1);
        await genreChoice.click();
        await preview.locator('li').first().waitFor();
        assert.equal(await newSongs.isEnabled(), true);
        assert.equal(await preview.locator('li:visible').count(), 24);
        assert.equal(await page.locator('.qp-count').innerText(), '24 songs');
        const [first, second] = await Promise.all([preview.locator('li').nth(0).boundingBox(), preview.locator('li').nth(1).boundingBox()]);
        assert.equal(await preview.locator('li').first().locator('.cover').count(), 1);
        assert.equal(first.x, second.x);
        assert.ok(second.y >= first.y + first.height);
        assert.ok(first.y >= (await play.boundingBox()).y + (await play.boundingBox()).height);
        assert.equal(await page.locator('[data-qp-shelf]').count(), 1);
        assert.equal(await page.getByRole('button', {name:'Add a song', exact:true}).count(), 0);
        assert.equal(await page.getByText(/^Locked to:/).count(), 0);
        const badge = preview.getByRole('img', {name:'New to you'}).first();
        const star = badge.locator('svg');
        assert.equal(await star.getAttribute('viewBox'), '0 0 24 24');
        assert.equal(await star.getAttribute('fill'), 'none');
        const badgeBox = await badge.boundingBox();
        const starBox = await star.boundingBox();
        assert.ok(Math.abs(badgeBox.x + badgeBox.width / 2 - starBox.x - starBox.width / 2) <= 1);
        assert.ok(Math.abs(badgeBox.y + badgeBox.height / 2 - starBox.y - starBox.height / 2) <= 1);
        assert.ok((await page.locator('#qp-new-share').boundingBox()).height >= (profile.viewport.width >= 1920 ? 60 : 44));
        await genreChoice.click();
        await preview.waitFor({state:'hidden'});
        assert.equal(await play.getAttribute('aria-disabled'), 'true');
        const artist = page.getByRole('button', { name: 'North Atlas', exact: true });
        await artist.waitFor();
        const shelf = page.locator('.qp-shelf-items');
        const originalPlus = await add.boundingBox();
        if (phone) {
            assert.equal(await page.getByRole('button', {name:'Next artists'}).count(), 0);
        } else {
            await shelf.hover();
            await page.getByRole('button', {name:'Next artists'}).click();
            await page.waitForFunction(() => document.querySelector('.qp-shelf-items').scrollLeft > 0);
        }
        const scrolled = await shelf.evaluate(el => (el.scrollLeft = el.scrollWidth));
        assert.ok(scrolled > 0);
        await page.waitForFunction(() => document.querySelector('.qp-shelf-items').scrollLeft > 0);
        assert.deepEqual(await add.boundingBox(), originalPlus);
        await shelf.evaluate(el => { el.scrollLeft = 0; });
        await page.mouse.move(0, 0);
        await page.screenshot({path: screenshot(name, 'artists')});
        if (!phone) {
            await page.emulateMedia({reducedMotion:'no-preference'});
            await artist.hover();
            const portrait = artist.locator('.qp-art');
            await page.waitForFunction(() => {
                const hovered = document.querySelector('.qp-item:hover .qp-art');
                return hovered && new DOMMatrixReadOnly(getComputedStyle(hovered).transform).a > 1.07;
            });
            assert.equal(await artist.evaluate(el => getComputedStyle(el).outlineStyle), 'none');
            assert.equal(await portrait.evaluate(el => getComputedStyle(el).outlineStyle), 'none');
            await page.mouse.move(0, 0);
            await page.emulateMedia({reducedMotion:'reduce'});
        }
        assert.equal(await artist.getAttribute('aria-pressed'), 'false');
        await artist.press('Space');
        await page.locator('.qp-count', {hasText:/^24 songs$/}).waitFor();
        assert.equal(await artist.getAttribute('aria-pressed'), 'true');
        await artist.press('ArrowRight');
        assert.equal(await page.evaluate(() => document.activeElement.getAttribute('aria-label')), 'Glass Harbor');
        assert.equal(await page.evaluate(() => getComputedStyle(document.activeElement.querySelector('.qp-art')).outlineStyle), 'solid');
        assert.equal(await page.evaluate(() => getComputedStyle(document.activeElement).outlineStyle), 'none');

        await add.click();
        const input = page.getByRole('searchbox', {name:'Search artists'});
        await input.waitFor();
        assert.equal(await input.getAttribute('id'), 'q');
        assert.equal(await page.locator('.quick-play input[type=search]:visible').count(), 0);
        await page.waitForFunction(() => document.activeElement.id === 'q');
        await input.press('Escape');
        await page.waitForFunction(() => document.activeElement.id === 'qp-artists-add');
        await add.click();
        await input.pressSequentially('June Echo');
        const juneGhost = page.locator('.qp-artists .is-ghost').filter({ hasText: 'June Echo' });
        await page.locator('.qp-artists .is-ghost').filter({hasText:'Silver Current'}).waitFor({state:'hidden'});
        await juneGhost.waitFor();
        await page.screenshot({path:screenshot(name, 'artist-search')});
        await input.press('Enter');
        await page.waitForFunction(() => document.activeElement.id === 'qp-artist-results');
        await input.focus();
        await input.press('ArrowDown');
        await page.keyboard.press('Enter');
        const picked = page.locator('.qp-artists [aria-pressed=true]').filter({hasText:'June Echo'});
        await picked.waitFor();
        await page.waitForFunction(id => document.activeElement.id === id, await picked.getAttribute('id'));
        await add.waitFor();
        await page.locator('.qp-count', {hasText:/^24 songs$/}).waitFor();
        const songSearch = page.getByRole('searchbox', {name:'Song or artist'});
        await songSearch.waitFor();
        assert.equal(await songSearch.inputValue(), '');
        await play.scrollIntoViewIfNeeded();
        await page.screenshot({path:screenshot(name, 'playlist')});
        const filters = page.getByRole('button', {name:'More filters'});
        await filters.click();
        const sheet = page.getByRole('dialog', {name:'More filters'});
        const close = sheet.getByRole('button', {name:'Close', exact:true});
        const closeBox = await close.boundingBox();
        assert.equal(closeBox.width, closeBox.height);
        assert.ok(closeBox.width >= 44);
        assert.equal(await close.evaluate(el => document.activeElement === el), true);
        const genreSearch = sheet.getByRole('searchbox', {name:'Search genres'});
        await genreSearch.fill('AMBIENT');
        const genre = sheet.getByRole('button', {name:'Ambient', exact:true});
        await genre.press('Space');
        await page.waitForFunction(() => document.activeElement.getAttribute('aria-pressed') === 'true');
        await genreSearch.fill('');
        await genre.press('Space');
        await page.waitForFunction(() => document.activeElement.id === 'qp-genre-search');
        await genreSearch.fill('drum and bass');
        const drum = sheet.getByRole('group', {name:'Genre suggestions'}).getByRole('button');
        await drum.first().waitFor();
        assert.equal(await drum.count(), 1);
        const drumLabel = await drum.innerText();
        await drum.click();
        await genreSearch.fill('');
        await sheet.getByRole('radio', {name:'Any'}).press('ArrowRight');
        await sheet.getByRole('radio', {name:'English', checked:true}).waitFor();
        await sheet.getByRole('radio', {name:'Spanish'}).click();
        await sheet.getByRole('radio', {name:'Spanish', checked:true}).waitFor();
        assert.equal(await sheet.getByRole('radio', {name:'Russian'}).count(), 1);
        assert.equal(await sheet.getByRole('radio', {name:'German'}).count(), 0);
        await sheet.getByRole('button', {name:'1990s'}).click();
        await sheet.getByRole('button', {name:'1990s', pressed:true}).waitFor();
        assert.equal(await sheet.getByRole('switch').count(), 0);
        await page.screenshot({path: screenshot(name, 'filters')});
        if (phone) {
            await page.setViewportSize({width: profile.viewport.height, height: profile.viewport.width});
            const genreRow = await sheet.locator('.qp-row').nth(0).boundingBox();
            const languageRow = await sheet.locator('.qp-row').nth(1).boundingBox();
            const eraRow = await sheet.locator('.qp-row').nth(2).boundingBox();
            assert.ok(genreRow.x + genreRow.width <= languageRow.x, `${name}: landscape genre and language overlap`);
            assert.ok(Math.abs(genreRow.y - languageRow.y) <= 1, `${name}: landscape genre and language start on different rows`);
            assert.equal(eraRow.x, languageRow.x, `${name}: landscape era does not sit below language`);
            await page.setViewportSize(profile.viewport);
        }
        await close.click();
        await sheet.waitFor({state:'hidden'});
        assert.equal(await filters.evaluate(el => document.activeElement === el), true);
        await genres.getByRole('button', {name:drumLabel, exact:true, pressed:true}).waitFor();
        await newSongs.press('Home');
        await page.locator('.qp-count', {hasText:/^16 songs$/}).waitFor();
        const overflow = await page.evaluate(() => document.documentElement.scrollWidth - innerWidth);
        assert.ok(overflow <= 1, `${name}: page scrolls sideways by ${overflow}px`);
        await page.locator('#qp-play').focus();
        assert.equal(await page.evaluate(() => document.activeElement.id), 'qp-play');
        await page.waitForFunction(() => document.querySelector('#qp-play').getAttribute('aria-disabled') === 'false');
        await page.locator('#qp-play').click();
        await page.locator('#now-title').getByText('First Light').waitFor();
        assert.deepEqual(errors, []);
        console.log(name, 'ok');
    }
})().catch(error => { console.error(error); process.exitCode = 1; });
