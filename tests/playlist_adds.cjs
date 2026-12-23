// Add to playlist closes at once and saves in the background (23 Dec 2026): a second song added while the first is still being
// stored, a playlist changed on another device, a song that cannot be stored, and choices that survive a restart.
// ADDS_CAPTURE=<folder> saves screenshots.
const assert = require('node:assert/strict');
const path = require('node:path');
const root = path.resolve(__dirname, '..');
const {chromium, webkit, devices} = require(require.resolve('playwright', {paths: [root, path.resolve(root, '../agent-dock')]}));
const {origin, runWithFixture, fixturePage} = require('./music_popup_unification.cjs');
const capture = process.env.ADDS_CAPTURE || process.env.FITNESS_CAPTURE;
const hu = process.env.FAMILYHUB_LANGUAGE === 'hu';
const text = hu
    ? {adding: 'Hozzáadás...', added: (song, list) => `${song} hozzáadva ide: ${list}.`, removed: (song, list) => `${song} eltávolítva innen: ${list}.`, failed: 'Trumpets nem került be ide: Weekend Drive.', done: 'Kész'}
    : {adding: 'Adding...', added: (song, list) => `Added ${song} to ${list}.`, removed: (song, list) => `Removed ${song} from ${list}.`, failed: 'Trumpets was not added to Weekend Drive.', done: 'Done'};

const profiles = [
    ['windows', chromium, {viewport: {width: 1280, height: 800}}],
    ['mac', webkit, {viewport: {width: 1280, height: 800}, deviceScaleFactor: 2}],
    ['android', chromium, devices['Pixel 7']],
    ['iphone', webkit, devices['iPhone 13']],
].filter(([name]) => !process.argv[2] || name === process.argv[2]);

async function check(name, engine, options) {
    const browser = await engine.launch();
    try {
        const page = await fixturePage(browser, {...options, colorScheme: 'dark'});
        const errors = [];
        page.on('pageerror', error => errors.push(error.message));
        page.setDefaultTimeout(10000);
        const post = route => page.request.post(origin + '/fixture/' + route);
        const press = node => options.isMobile ? node.tap() : node.click();
        const dialog = page.locator('#song-playlist-dialog'), done = page.locator('#playlist-picker-done');
        const row = list => dialog.locator('.pe-choice', {hasText: list});
        const ticked = async (list, state) => { await dialog.locator(`.pe-choice[aria-checked="${state}"]`, {hasText: list}).waitFor(); };
        const toast = message => page.locator('.fh-toast-stack', {hasText: message}).waitFor();
        const shot = async state => { await page.waitForTimeout(500); if (capture) await page.screenshot({path: path.join(capture, `${name}${hu ? '-hu' : ''}-${state}.png`)}); };
        const open = async id => { await press(page.locator('#add-' + id)); await dialog.waitFor(); };
        const save = async id => {
            const began = Date.now();
            await press(done);
            await dialog.waitFor({state: 'hidden'});
            assert(Date.now() - began < 3000, name + ' the dialog closes without waiting for the song');
            await page.waitForFunction(expected => document.activeElement?.id === expected, 'add-' + id);
        };
        const holds = async (list, id, wanted = true) => {
            for (let i = 0; i < 100; i++) {
                const songs = (await (await page.request.get(origin + '/fixture/playlist-adds')).json())[list] ?? [];
                const count = songs.filter(song => song === id).length;
                assert(count < 2, `${name} ${id} is in ${list} once`);
                if ((count === 1) === wanted) return;
                await page.waitForTimeout(200);
            }
            assert.fail(`${name} ${list} ${wanted ? 'never got' : 'kept'} ${id}`);
        };
        const start = async () => { await page.goto(origin + '/outage/playlist-adds'); await page.locator('#add-NewSong0001').waitFor(); };
        await post('playlist-adds/reset');
        await post('startup/playlist-adds');
        await start();

        await open('NewSong0001');
        await press(row('Quiet Mornings'));
        await ticked('Quiet Mornings', true);
        await press(row('Weekend Drive'));
        await ticked('Weekend Drive', true);
        await save('NewSong0001');

        // The next song starts on a clean, usable dialog while the first one is still being stored.
        await open('NewSong0002');
        assert.equal(await dialog.locator('[aria-checked="true"]').count(), 0, name + ' the second song starts with nothing ticked');
        assert.equal(await done.getAttribute('aria-disabled'), 'false', name + ' Done works for the second song');
        assert.equal((await done.textContent()).trim(), text.done);
        assert.equal(await dialog.getByText(text.adding).count(), 0, name + ' the first song does not show on the second');
        await press(row('Quiet Mornings'));
        await ticked('Quiet Mornings', true);
        await save('NewSong0002');

        await open('NewSong0001');
        await ticked('Weekend Drive', true);
        assert.equal(await dialog.getByText(text.adding).count(), 2, name + ' both playlists say the song is on its way');
        await shot('on-its-way');
        await post('playlist-adds/NewSong0002/done');
        await toast(text.added('Wiggle', 'Quiet Mornings'));
        await holds('Quiet Mornings', 'NewSong0002');
        assert(await dialog.isVisible(), name + ' a finished song leaves the open dialog alone');
        await post('playlist-adds/conflict');
        await post('playlist-adds/NewSong0001/done');
        await holds('Quiet Mornings', 'NewSong0001');
        await holds('Weekend Drive', 'NewSong0001');
        await toast(text.added('Talk Dirty', 'Quiet Mornings, Weekend Drive'));
        await dialog.getByText(text.adding).first().waitFor({state: 'detached'});
        await ticked('Weekend Drive', true);
        await press(row('Weekend Drive'));
        await ticked('Weekend Drive', false);
        await save('NewSong0001');
        await holds('Weekend Drive', 'NewSong0001', false);
        await toast(text.removed('Talk Dirty', 'Weekend Drive'));
        await shot('toasts');
        const spill = await page.evaluate(() => ({page: document.documentElement.scrollWidth - document.documentElement.clientWidth, inner: innerWidth, client: document.documentElement.clientWidth, stack: document.querySelector('.fh-toast-stack').getBoundingClientRect().toJSON(), toasts: [...document.querySelectorAll('.fh-toast-stack > *')].map(node => node.getBoundingClientRect().right - document.documentElement.clientWidth)}));
        assert(spill.page <= 0 && spill.toasts.every(right => right <= 0), name + ' the messages fit the window ' + JSON.stringify(spill));

        // A song that cannot be stored says so, and can be tried again.
        await post('playlist-adds/NewSong0003/error');
        await open('NewSong0003');
        await press(row('Weekend Drive'));
        await ticked('Weekend Drive', true);
        await save('NewSong0003');
        await page.waitForTimeout(3500);
        await open('NewSong0003');
        await dialog.locator('.fh-notice', {hasText: text.failed}).waitFor();
        await ticked('Weekend Drive', false);
        await shot('failed');
        await post('playlist-adds/NewSong0003/running');
        await press(row('Weekend Drive'));
        await ticked('Weekend Drive', true);
        await save('NewSong0003');

        // Closing the app does not lose the choice.
        await start();
        await open('NewSong0003');
        await ticked('Weekend Drive', true);
        await dialog.getByText(text.adding).waitFor();
        await post('playlist-adds/NewSong0003/done');
        await holds('Weekend Drive', 'NewSong0003');
        await dialog.getByText(text.adding).waitFor({state: 'detached'});
        await page.keyboard.press('Escape');
        await dialog.waitFor({state: 'hidden'});
        await page.waitForFunction(() => document.activeElement?.id === 'add-NewSong0003');
        assert.deepEqual(errors, []);
        console.log('PASS ' + name);
    } catch (error) {
        const shown = browser.contexts()[0]?.pages()[0];
        if (capture && shown) await shown.screenshot({path: path.join(capture, name + '-failure.png')});
        throw error;
    } finally {
        await browser.close();
    }
}

runWithFixture(async () => {
    for (const [name, engine, options] of profiles) await check(name, engine, options);
    await fetch(origin + '/fixture/startup/none', {method: 'POST'});
});
