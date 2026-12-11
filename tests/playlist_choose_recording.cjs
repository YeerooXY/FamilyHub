// Songs the server could not match (11 Dec 2026): the warning and the row open the recording choices for that
// entry, so a chosen recording replaces it in place. Checked on the four default profiles.
const assert = require('node:assert/strict');
const path = require('node:path');
const root = path.resolve(__dirname, '..');
const {chromium, webkit, devices} = require(require.resolve('playwright', {paths: [root, path.resolve(root, '../agent-dock')]}));
const origin = process.env.POPUP_URL || 'http://127.0.0.1:38869';

async function check(name, engine, profile, phone) {
    const browser = await engine.launch();
    const page = await browser.newPage({...profile, reducedMotion: 'reduce'});
    page.setDefaultTimeout(10000);
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    const focused = id => page.waitForFunction(id => document.activeElement.id === id, id);
    try {
        await page.request.post(origin + '/fixture/startup/none');
        await page.goto(origin);
        await page.locator('.hub-card.hub-music').click();
        await page.locator('#music-navigation').getByRole('button', {name: 'Playlists', exact: true}).click();
        await page.locator('.playlist-card', {hasText: 'First Listen'}).click();
        await focused('view-title');
        const row = page.locator('.song-row', {hasText: 'Station Lights'});
        await row.waitFor();
        const play = row.locator('.song-primary');
        const playId = await play.getAttribute('id');
        const dialog = page.locator('#transfer-review-dialog');
        const warning = row.getByRole('button', {name: 'Choose a recording for Station Lights'});
        if (!phone) {
            assert(await warning.isVisible(), 'The warning is a button for playlist editors');
            await warning.press('Enter');
        } else {
            await play.click();
        }
        await dialog.locator('.transfer-candidate').first().waitFor();
        assert.equal(await dialog.locator('.transfer-review-song strong').textContent(), 'Station Lights');
        assert(await dialog.evaluate(node => node.contains(document.activeElement)), 'The choices take the focus');
        if (process.env.CHOOSE_RECORDING_CAPTURE) await page.screenshot({path: path.join(process.env.CHOOSE_RECORDING_CAPTURE, name + '-choices.png')});
        await page.keyboard.press('Escape');
        await dialog.waitFor({state: 'hidden'});
        // Escape returns to the control that opened the choices; choosing a recording returns to the row.
        const opener = phone ? playId : await warning.getAttribute('id');
        await focused(opener).catch(async error => { throw new Error('Focus is on ' + await page.evaluate(() => document.activeElement.id || document.activeElement.tagName)); });
        assert.equal(await page.locator('#q').inputValue().catch(() => ''), '', 'The row no longer starts a general search');
        assert.deepEqual(errors, []);
        console.log(name + ' passed');
    } catch (error) {
        await page.screenshot({path: path.join(root, '.local', 'choose-recording-' + name + '-failed.png')}).catch(() => {});
        throw error;
    } finally {
        await browser.close();
    }
}

(async () => {
    await check('pc', chromium, {viewport: {width: 1440, height: 810}});
    await check('mac', webkit, {...devices['Desktop Safari'], viewport: {width: 1280, height: 720}});
    await check('android', chromium, {...devices['Pixel 7'], viewport: {width: 390, height: 760}}, true);
    await check('iphone', webkit, {...devices['iPhone 14'], viewport: {width: 390, height: 760}}, true);
})().catch(error => { console.error(error); process.exitCode = 1; });
