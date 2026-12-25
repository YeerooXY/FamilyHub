// Who can listen to and who can edit a playlist (22 Dec 2026): the wording under the title, choosing an editor, and focus
// after Escape and Done, on the four default browser profiles and a 360 px phone. ACCESS_CAPTURE=<folder> saves screenshots.
const assert = require('node:assert/strict');
const path = require('node:path');
const root = path.resolve(__dirname, '..');
const {chromium, webkit, devices} = require(require.resolve('playwright', {paths: [root, path.resolve(root, '../agent-dock')]}));
const {origin, runWithFixture, fixturePage} = require('./music_popup_unification.cjs');
const capture = process.env.ACCESS_CAPTURE;
const hu = process.env.FAMILYHUB_LANGUAGE === 'hu';
const text = hu
    ? {listen: 'A család hallgathatja', choose: 'Szerkesztők kiválasztása', one: 'June szerkesztheti', edit: 'Szerkesztheted', own: 'Saját lista', hear: 'Meghallgathatod'}
    : {listen: 'Family can listen', choose: 'Choose who can edit', one: 'June can edit', edit: 'You can edit', own: 'Private playlist', hear: 'You can listen'};

const profiles = [
    ['windows-chromium-1280', chromium, {viewport: {width: 1280, height: 800}}],
    ['mac-webkit-1280', webkit, {viewport: {width: 1280, height: 800}, deviceScaleFactor: 2}],
    ['android-chrome-pixel7', chromium, devices['Pixel 7']],
    ['android-chrome-360', chromium, {...devices['Pixel 7'], viewport: {width: 360, height: 740}}],
    // On its side the list is long: a tap right after the scroll once opened the neighbouring playlist.
    ['android-chrome-sideways', chromium, {...devices['Pixel 7'], viewport: {width: 740, height: 360}}],
    ['iphone-safari-13', webkit, devices['iPhone 13']],
];

async function check(name, engine, options) {
    const browser = await engine.launch();
    try {
        const page = await fixturePage(browser, {...options, colorScheme: 'dark'});
        const errors = [];
        page.on('pageerror', error => errors.push(error.message));
        const shot = async state => {
            await page.evaluate(() => Promise.all(document.getAnimations().filter(a => a.effect.getTiming().iterations !== Infinity).map(a => a.finished.catch(() => {}))));
            if (capture) await page.screenshot({path: path.join(capture, `${name}${hu ? '-hu' : ''}-${state}.png`)});
        };
        const press = node => options.isMobile ? node.tap() : node.click();
        const focused = id => page.waitForFunction(expected => document.activeElement?.id === expected, id);
        const kind = page.locator('.playlist-kind'), editors = page.locator('#playlist-coauthors'), dialog = page.locator('#playlist-coauthors-dialog');
        const says = (node, value) => node.filter({hasText: value}).waitFor();
        await page.request.post(origin + '/fixture/startup/playlist-access');
        await page.goto(origin);
        await press(page.locator('.hub-card.hub-music'));
        await press(page.locator(`#music-navigation button[aria-label="${hu ? 'Lejátszási listák' : 'Playlists'}"]:visible`));
        await press(page.locator('[data-playlist-key="fixture:AccessOwner00000000000"]'));
        await says(kind, text.listen);
        await says(editors, text.choose);
        const box = await editors.boundingBox();
        assert(box.height > 43.9, name + ' editor button is ' + box.height + ' px tall');
        assert(await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth), name + ' spills sideways');
        await shot('owner');
        await press(editors);
        await dialog.waitFor();
        await shot('dialog');
        await page.keyboard.press('Escape');
        await dialog.waitFor({state: 'hidden'});
        await focused('playlist-coauthors');
        await page.keyboard.press('Enter');
        await dialog.waitFor();
        // A whole row is the button: a tap ticks it, another takes the tick back, Space ticks it too, and focus stays on the row.
        const june = dialog.getByRole('checkbox', {name: 'June'}), done = dialog.locator('#coauthors-done');
        const ticked = value => page.waitForFunction(expected => [...document.querySelectorAll('#playlist-coauthors-dialog [role=checkbox]')].find(row => row.textContent.includes('June'))?.getAttribute('aria-checked') === expected, value);
        await press(june); await ticked('true');
        await press(june); await ticked('false');
        await june.focus();
        await page.keyboard.press('Space'); await ticked('true');
        assert.equal(await june.evaluate(row => row === document.activeElement), true, name + ' the row keeps focus');
        const sizes = await dialog.evaluate(node => { const rect = item => item.getBoundingClientRect(); const box = rect(node), button = rect(node.querySelector('#coauthors-done')); return {
            rows: Math.min(...[...node.querySelectorAll('[role=checkbox]')].map(row => rect(row).height)), button: button.height, wide: button.width / box.width,
            inside: button.bottom <= innerHeight && box.top >= 0, sideways: node.scrollWidth > node.clientWidth}; });
        assert(sizes.rows >= 44 && sizes.button > 43.9 && sizes.wide > .8 && sizes.inside && !sizes.sideways, name + ' ' + JSON.stringify(sizes));
        await shot('dialog-ticked');
        await press(done);
        await dialog.waitFor({state: 'hidden'});
        await says(editors, text.one);
        await focused('playlist-coauthors');
        await press(page.locator('#share-playlist'));
        await says(kind, text.own);
        await says(editors, text.one);
        await shot('one-editor');
        await press(page.locator('.playlist-back'));
        await press(page.locator('[data-playlist-key="june:shared"]'));
        await says(kind, text.edit);
        assert.equal(await editors.count(), 0, name + ' only the owner chooses editors');
        await shot('co-author');
        await press(page.locator('.playlist-back'));
        await press(page.locator('[data-playlist-key="june:AccessViewer0000000000"]'));
        await says(kind, text.hear);
        assert.equal(await editors.count(), 0, name + ' a listener cannot choose editors');
        await shot('listener');
        assert.deepEqual(errors, []);
        console.log('PASS ' + name);
    } catch (error) {
        const open = browser.contexts()[0]?.pages()[0];
        if (capture && open) await open.screenshot({path: path.join(capture, name + '-failure.png')});
        throw error;
    } finally {
        await browser.close();
    }
}

runWithFixture(async () => {
    for (const [name, engine, options] of profiles) await check(name, engine, options);
    await fetch(origin + '/fixture/startup/none', {method: 'POST'});
});
