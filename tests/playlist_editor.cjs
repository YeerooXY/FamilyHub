// The playlist editor (11 Dec 2026): one screen for new and existing playlists, checked on the four default profiles.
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
    const focused = () => page.evaluate(() => document.activeElement.id || document.activeElement.tagName);
    // Opening a page moves focus to its heading; typing before that lands would lose the focus race.
    const settle = async () => { await page.waitForFunction(() => document.activeElement !== document.body); await page.waitForTimeout(400); };
    const rows = () => page.locator('#pe-rows .pe-row strong').allTextContents();
    const shot = async label => {
        if (!process.env.PLAYLIST_EDITOR_CAPTURE) return;
        await page.waitForTimeout(250);
        await page.screenshot({path: path.join(process.env.PLAYLIST_EDITOR_CAPTURE, name + '-' + label + '.png')});
    };
    const fits = async label => assert.deepEqual(await page.evaluate(() => {
        const main = document.getElementById('content'), editor = document.getElementById('playlist-editor').getBoundingClientRect();
        return {wide: document.documentElement.scrollWidth > innerWidth, tall: document.documentElement.scrollHeight > innerHeight,
            main: main.scrollHeight > main.clientHeight || main.scrollWidth > main.clientWidth, below: editor.bottom > innerHeight + 1};
    }), {wide: false, tall: false, main: false, below: false}, name + ' ' + label + ' must fit the window');
    try {
        await page.request.post(origin + '/fixture/startup/none');
        await page.goto(origin);
        await page.locator('.hub-card.hub-music').click();
        await page.locator('#music-navigation').getByRole('button', {name: 'Playlists', exact: true}).click();
        const create = page.locator('#create-playlist');
        await create.waitFor();
        await settle();
        assert.equal(await page.locator('.playlist-grid').first().locator('.playlist-card').first().getAttribute('id'), 'create-playlist', 'New playlist leads the list');
        await shot('list');
        await page.locator('#playlist-search').fill('quiet');
        await create.waitFor({state: 'detached'});
        await page.locator('#playlist-search').fill('');
        await create.waitFor();

        // New playlist
        await create.press('Enter');
        await page.locator('#playlist-editor').waitFor();
        await page.waitForFunction(() => document.activeElement.id === 'view-title');
        assert.equal(await page.locator('.app-header').isVisible(), !phone, 'A phone gives the editor the whole window');
        await fits('new');
        await shot('new');
        const choices = page.locator('.pe-choice');
        await page.waitForTimeout(400);
        await choices.nth(0).press('Space');
        await page.waitForFunction(() => document.querySelector('.pe-choice').getAttribute('aria-checked') === 'true');
        assert.equal(await focused(), await choices.nth(0).getAttribute('id'), 'Ticking a song keeps focus on it');
        await choices.nth(2).click();
        await choices.nth(3).click();
        assert.equal(await choices.nth(3).evaluate(node => node.getBoundingClientRect().height), 60);
        await page.locator('#pe-source-import').click();
        await page.locator('#pe-link').waitFor();
        await fits('import');
        await shot('import');
        const spacing = await page.locator('.pe-link').evaluate(node => {
            const icon = node.querySelector('.icon').getBoundingClientRect(), field = node.querySelector('input').getBoundingClientRect();
            return field.left - icon.right;
        });
        assert(spacing >= 4, 'The link icon covers the text');
        const ends = await page.locator('.pe-link').evaluate(node => {
            const box = node.getBoundingClientRect(), icon = node.querySelector(':scope > .icon').getBoundingClientRect();
            const button = node.querySelector('button .icon').getBoundingClientRect();
            return {start: icon.left - box.left, end: box.right - button.right};
        });
        assert(Math.abs(ends.start - ends.end) <= 4, `The paste icon sits as far from the end as the link icon from the start: ${JSON.stringify(ends)}`);
        // A copied link offered in the empty field is taken with Tab.
        await page.locator('#pe-link').evaluate(node => { node.dataset.suggest = 'https://open.spotify.com/playlist/37i9dQZF1DXcBWIGoYBM5M'; node.focus(); });
        await page.keyboard.press('Tab');
        await page.waitForFunction(() => document.querySelector('#pe-link').value.includes('spotify') && document.activeElement.id === 'pe-link');
        await page.locator('.pe-link button').waitFor();
        await page.locator('.pe-link button').click();
        await page.waitForFunction(() => document.querySelector('#pe-link').value === '' && document.activeElement.id === 'pe-link');
        await page.locator('#pe-add-description').click();
        await page.waitForFunction(() => document.activeElement.id === 'pe-description');
        await fits('writing');
        await shot('writing');
        await page.locator('#pe-description').fill('One line. '.repeat(25).trim());
        await page.locator('#pe-done-writing').press('Enter');
        await page.waitForFunction(() => document.activeElement.id === 'pe-write');
        await page.locator('.fh-clamped[data-overflows] > button').click();
        await page.locator('.fh-clamped[data-open]').waitFor();
        await fits('a long description');
        await shot('described');

        // Order
        if (phone) await page.locator('#pe-tab-songs').click();
        await page.waitForFunction(() => document.querySelectorAll('#pe-rows .pe-row').length === 3);
        const before = await rows();
        assert.equal(before.length, 3);
        const grip = page.locator('.pe-grip').first(), gripId = await grip.getAttribute('id');
        await grip.focus();
        await page.keyboard.press('ArrowDown');
        await page.waitForFunction(first => document.querySelector('#pe-rows .pe-row strong').textContent !== first, before[0]);
        assert.deepEqual(await rows(), [before[1], before[0], before[2]]);
        await page.waitForFunction(id => document.activeElement.id === id, gripId);
        const box = await page.locator('.pe-grip').nth(2).boundingBox();
        await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
        await page.mouse.down();
        for (let step = 1; step <= 6; step++) { await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2 - step * 20); await page.waitForTimeout(30); }
        await shot('dragging');
        await page.mouse.up();
        await page.waitForFunction(first => document.querySelector('#pe-rows .pe-row strong').textContent === first, before[2]);
        assert.deepEqual(await rows(), [before[2], before[1], before[0]]);
        assert(await page.locator('#pe-rows .pe-row').evaluateAll(nodes => nodes.every(node => !node.style.translate)), 'A dropped row keeps its offset');
        await page.waitForFunction(() => document.activeElement.classList.contains('pe-grip') && document.activeElement.closest('.pe-row').dataset.position === '0');
        await page.locator('.pe-row .pe-icon').nth(1).press('Enter');
        await page.waitForFunction(() => document.querySelectorAll('#pe-rows .pe-row').length === 2);
        await page.waitForFunction(() => document.activeElement.id.startsWith('pe-remove-'));
        await fits('songs');
        await shot('songs');

        // Leaving with changes asks first; the draft stays while another view is open.
        await page.locator('#pe-back').press('Enter');
        await page.locator('#pe-discard-dialog[open]').waitFor();
        await page.waitForFunction(() => document.activeElement.id === 'pe-keep');
        await page.waitForTimeout(400);
        await shot('discard');
        await page.locator('#pe-keep').press('Enter');
        await page.locator('#pe-discard-dialog[open]').waitFor({state: 'detached'});
        assert.notEqual(await focused(), 'BODY');
        if (!phone) {
            await page.locator('#music-navigation').getByRole('button', {name: 'Your library', exact: true}).click();
            await page.locator('#playlist-editor').waitFor({state: 'hidden'});
            await page.locator('#music-navigation').getByRole('button', {name: 'Playlists', exact: true}).click();
            await page.locator('#playlist-editor').waitFor();
            await settle();
            assert.equal((await rows()).length, 2, 'Visiting another view lost the draft');
        }
        await page.locator('#pe-settings').press('Enter');
        await page.locator('#pe-settings-dialog[open]').waitFor();
        await page.waitForTimeout(400);
        await shot('settings');
        await page.keyboard.press('Escape');
        await page.waitForFunction(() => document.activeElement.id === 'pe-settings');
        await page.locator('#pe-back').click();
        await page.locator('#pe-discard').click();
        await create.waitFor();
        await page.waitForFunction(() => document.activeElement.id === 'create-playlist');

        // Existing playlist
        await page.locator('.playlist-card').nth(1).click();
        await page.locator('#playlist-menu-toggle').click();
        await page.waitForFunction(() => document.activeElement.closest('#playlist-options'));
        await page.locator('#playlist-details-open').press('Enter');
        await page.locator('#playlist-editor').waitFor();
        await page.waitForFunction(() => document.querySelectorAll('#pe-rows .pe-row').length > 0);
        await fits('edit');
        await shot('edit');
        await page.locator('#pe-back').click();
        await page.locator('#playlist-editor').waitFor({state: 'detached'});
        await page.waitForFunction(() => document.activeElement.id === 'playlist-menu-toggle');
        await page.locator('#playlist-menu-toggle').press('Enter');
        console.log(name + ' passed');
    } catch (error) {
        await page.screenshot({path: path.join(process.env.PLAYLIST_EDITOR_CAPTURE || root + '/.local', name + '-failed.png')}).catch(() => {});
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
