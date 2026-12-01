// Quick play from Home on PC, Mac, Android and iPhone, with extra narrow and TV widths.
const assert = require('node:assert/strict');
const path = require('node:path');
const root = path.resolve(__dirname, '..');
require('node:fs').mkdirSync(path.join(root, '.local'), {recursive: true});
const paths = [root, path.resolve(root, '../agent-dock')];
const {chromium, webkit, devices} = require(require.resolve('playwright', {paths}));
const origin = 'http://127.0.0.1:38869';
const strip = ({defaultBrowserType, ...p}) => p;
(async () => {
    for (const [name, engine, profile] of [['pc-1280', chromium, {viewport: {width: 1280, height: 860}}],
        ['tv-2000', chromium, {viewport: {width: 2000, height: 1060}}], ['mac-1440', webkit, {viewport: {width: 1440, height: 900}}],
        ['pixel7', chromium, strip(devices['Pixel 7'])], ['iphone13', webkit, strip(devices['iPhone 13'])],
        ['phone-360', chromium, {...strip(devices['Pixel 7']), viewport: {width: 360, height: 800}}]]) {
        const browser = await engine.launch();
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
        await preview.locator('li').first().waitFor();
        assert.equal(await preview.locator('li:visible').count(), phone ? 3 : 5);
        assert.equal(await page.locator('.qp-count').innerText(), '12 songs');
        if (phone) {
            const dock = await page.locator('.qp-dock').boundingBox();
            const navigation = await page.locator('.sidebar').boundingBox();
            const play = await page.locator('#qp-play').boundingBox();
            assert.ok(dock.y + dock.height <= navigation.y + 1, `${name}: dock overlaps navigation`);
            assert.ok(play.width >= dock.width - 22, `${name}: Play does not span the dock`);
        }
        const artist = page.getByRole('button', { name: 'North Atlas', exact: true });
        await artist.waitFor();
        assert.equal(await artist.getAttribute('aria-pressed'), 'true');
        await artist.press('Space');
        await page.locator('.qp-count').getByText('7 songs', {exact: true}).waitFor();
        assert.equal(await artist.getAttribute('aria-pressed'), 'false');
        await artist.press('ArrowRight');
        assert.equal(await page.evaluate(() => document.activeElement.getAttribute('aria-label')), 'Glass Harbor');

        const add = page.getByRole('button', {name:'Add an artist', exact:true});
        await add.click();
        const input = page.getByRole('searchbox', {name:'Search artists'});
        await input.waitFor();
        const searchId = await input.getAttribute('id');
        if (phone) assert.equal(await input.evaluate(el => document.activeElement === el), false);
        else await page.waitForFunction(id => document.activeElement.id === id, searchId);
        await input.press('Escape');
        await page.waitForFunction(() => document.activeElement.id === 'qp-artists-add');
        await add.click();
        await input.pressSequentially('June Echo');
        const juneGhost = page.locator('.qp-artists .is-ghost').filter({ hasText: 'June Echo' });
        await page.locator('.qp-artists .is-ghost').filter({hasText:'Silver Current'}).waitFor({state:'hidden'});
        await juneGhost.waitFor();
        await input.press('ArrowDown');
        await page.keyboard.press('Enter');
        const picked = page.locator('.qp-artists [aria-pressed=true]').filter({hasText:'June Echo'});
        await picked.waitFor();
        await page.waitForFunction(id => document.activeElement.id === id, await picked.getAttribute('id'));
        await add.waitFor();
        await page.locator('.qp-count').getByText('12 songs', {exact:true}).waitFor();

        const queue = page.getByRole('button', {name:'Open full queue'});
        await queue.click();
        await page.locator('#qp-queue[open]').waitFor();
        assert.equal(await page.locator('#qp-queue li').count(), 12);
        if (phone) {
            const drawer = await page.locator('#qp-queue').boundingBox();
            const play = await page.locator('#qp-play').boundingBox();
            assert.ok(drawer.y + drawer.height <= play.y + 1, `${name}: queue drawer overlaps Play`);
        }
        await page.keyboard.press('Escape');
        await page.locator('#qp-queue[open]').waitFor({state:'hidden'});
        assert.equal(await queue.evaluate(el => document.activeElement === el), true);
        await page.getByRole('button', {name:'More filters'}).click();
        await page.locator('#qp-filter-sheet[open] .qp-chips .qp-chip').first().click();
        await page.locator('#qp-filter-sheet[open] .qp-decades .qp-chip').nth(3).click();
        await page.locator('#qp-filter-close').click();
        await page.getByRole('switch', {name:'New songs'}).uncheck();
        await page.waitForFunction(() => document.querySelector('.quick-play input[type="range"]')?.disabled === true);
        await page.locator('.qp-count').getByText('8 songs', {exact:true}).waitFor();
        const overflow = await page.evaluate(() => document.documentElement.scrollWidth - innerWidth);
        assert.ok(overflow <= 1, `${name}: page scrolls sideways by ${overflow}px`);
        await page.locator('#qp-play').focus();
        assert.equal(await page.evaluate(() => document.activeElement.id), 'qp-play');
        await page.screenshot({path: path.join(root, `.local/quickplay-${name}.png`), fullPage: false});
        await page.locator('#qp-play').click();
        await page.locator('#now-title').getByText('First Light').waitFor();
        assert.deepEqual(errors, []);
        console.log(name, 'ok');
        await browser.close();
    }
})().catch(error => { console.error(error); process.exitCode = 1; });
