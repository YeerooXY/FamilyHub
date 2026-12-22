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
        assert(box.height >= 44, name + ' editor button is ' + box.height + ' px tall');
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
        await dialog.locator('.coauthor-choice', {hasText: 'June'}).locator('input').check();
        await press(dialog.locator('.primary'));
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
