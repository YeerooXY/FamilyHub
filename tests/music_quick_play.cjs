// Quick play: opens from Home, chips and decades select, no sideways scroll, Play starts the picked queue. PC, Mac, Android, iPhone.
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
        ['pc-2000', chromium, {viewport: {width: 2000, height: 1060}}], ['mac-1440', webkit, {viewport: {width: 1440, height: 900}}],
        ['pixel7', chromium, strip(devices['Pixel 7'])], ['iphone13', webkit, strip(devices['iPhone 13'])]]) {
        const browser = await engine.launch();
        const page = await browser.newPage({...profile, reducedMotion: 'reduce'});
        page.setDefaultTimeout(15000);
        const errors = [];
        page.on('pageerror', e => errors.push(e.message));
        await page.request.post(origin + '/fixture/startup/none');
        await page.goto(origin);
        await page.locator('.hub-card.hub-music').click();
        const open = page.locator('#open-quick-play');
        await open.waitFor();
        await open.click();
        await page.locator('.quick-play').waitFor();
        await page.locator('.qp-songs li').first().waitFor();
        // Choose a genre chip and an era so the screenshot shows selected states.
        await page.locator('.qp-chips .qp-chip').first().click();
        await page.locator('.qp-decades .qp-chip').nth(3).click();
        await page.locator('.qp-decades .qp-chip').nth(4).click();
        await page.waitForTimeout(700);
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
