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
        const warning = row.getByRole('button', {name: 'Choose a recording for Station Lights'});
        const openReplace = async () => {
            await play.evaluate(node => node.scrollIntoView({block: 'center'}));
            // WebKit drops a tap while the list settles after Back; tap once the row is what lies under the finger.
            await page.waitForFunction(id => { const node = document.getElementById(id), r = node.getBoundingClientRect();
                return node.closest('.song-row').contains(document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2)); }, playId);
            if (!phone) await warning.press('Enter'); else await play.click();
            await page.locator('.replace-recording .rr-row').first().waitFor();
            await focused('replace-title');
        };
        if (!phone) assert(await warning.isVisible(), 'The warning is a button for playlist editors');
        await openReplace();
        const pageView = page.locator('.replace-recording');
        assert.equal(await page.locator('dialog[open]').count(), 0, 'No popup opens');
        assert.match(await pageView.locator('#replace-title').textContent(), /Station Lights/);
        assert.equal(await page.locator('#q').inputValue().catch(() => ''), '', 'The row no longer starts a general search');
        await pageView.locator('.rr-albums .rr-row').waitFor();
        assert.match(await pageView.locator('.rr-albums .song-quality').textContent(), /UHD/);
        // Every row shares the same column edges.
        const columns = await pageView.locator('.rr-row').evaluateAll(rows => rows.map(row =>
            ['.rr-duration', '.rr-source', '.rr-quality', '.rr-replace'].map(selector => Math.round(row.querySelector(selector).getBoundingClientRect().left))));
        for (const edges of columns) assert.deepEqual(edges, columns[0], 'columns line up');
        // No column overlaps the next one, including the widest quality tag.
        const overlaps = await pageView.locator('.rr-row').evaluateAll(rows => rows.flatMap(row => {
            const boxes = ['.rr-text', '.rr-duration', '.rr-source', '.rr-quality > *', '.rr-preview', '.rr-replace']
                .map(selector => row.querySelector(selector)).filter(node => node && node.getClientRects().length && getComputedStyle(node).display !== 'none')
                .filter(node => !(node.matches('.rr-preview') && node.style.gridColumn === '' && getComputedStyle(node).gridColumnStart === '1'))
                .map(node => [node.className, node.getBoundingClientRect()]);
            return boxes.slice(1).filter(([, box], i) => box.left < boxes[i][1].right - 0.5).map(([name], i) => boxes[i][0] + ' > ' + name);
        }));
        assert.deepEqual(overlaps, [], 'columns overlap');
        const fits = await page.evaluate(() => [...document.querySelectorAll('.rr-row')].every(row => row.scrollWidth <= row.clientWidth + 1)
            && document.documentElement.scrollWidth <= innerWidth);
        assert(fits, 'rows fit without sideways scroll');
        if (process.env.CHOOSE_RECORDING_CAPTURE) await page.screenshot({path: path.join(process.env.CHOOSE_RECORDING_CAPTURE, name + '-replace.png')});
        // Listening first starts the choice in the player.
        await pageView.locator('#rr-preview-0').click();
        await page.waitForFunction(() => document.getElementById('now-title')?.textContent.includes('Station Lights'));
        // Back returns to the control that opened the page.
        await pageView.locator('#replace-back').click();
        await row.waitFor();
        await focused(phone ? playId : await warning.getAttribute('id'));
        // Replace returns to the same row.
        await openReplace();
        await pageView.locator('#rr-replace-0').click();
        await row.waitFor();
        await focused(playId);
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
