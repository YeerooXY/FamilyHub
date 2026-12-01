// The volume bar and the mute button redraw at once: the player bar is its own component and must follow the player.
const assert = require('node:assert/strict');
const path = require('node:path');
const root = path.resolve(__dirname, '..');
const {chromium} = require(require.resolve('playwright', {paths: [root, path.resolve(root, '../agent-dock')]}));
const origin = 'http://127.0.0.1:38869';
(async () => {
    const browser = await chromium.launch();
    const page = await browser.newPage({viewport: {width: 1440, height: 900}});
    page.setDefaultTimeout(8000);
    const errors = [];
    page.on('pageerror', e => errors.push(e.message));
    try {
        await page.goto(origin);
        await page.getByRole('button', {name: /^Music/}).click();
        await page.waitForFunction(() => document.body.dataset.view === 'home');
        const level = () => page.evaluate(() => document.querySelector('.volume-meter').style.getPropertyValue('--volume-level'));
        assert.equal(await level(), '100%');
        await page.locator('#mute-toggle').click();
        await page.waitForFunction(() => document.querySelector('.volume-meter').style.getPropertyValue('--volume-level') === '0%');
        assert.equal(await page.locator('#mute-toggle').getAttribute('aria-label'), 'Unmute');
        await page.locator('#mute-toggle').click();
        await page.waitForFunction(() => document.querySelector('.volume-meter').style.getPropertyValue('--volume-level') === '100%');
        const box = await page.locator('.volume-meter').boundingBox();
        await page.mouse.click(box.x + box.width * 0.3, box.y + box.height / 2);
        await page.waitForFunction(() => {
            const value = parseFloat(document.querySelector('.volume-meter').style.getPropertyValue('--volume-level'));
            return value > 10 && value < 60;
        });
        assert.deepEqual(errors, []);
        console.log('Volume bar and mute follow the player.');
    } finally { await browser.close(); }
})();
