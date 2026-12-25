const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');
const root = path.resolve(__dirname, '..');
const {chromium, webkit, devices} = require(require.resolve('playwright', {paths: [root, path.resolve(root, '../agent-dock')]}));
const origin = process.env.POPUP_URL || 'http://127.0.0.1:38869';
const screenshots = path.join(root, '.local', 'better-quality');
const profiles = [
    ['windows-chromium', chromium, {viewport: {width: 1280, height: 900}}],
    ['mac-webkit-emulated', webkit, {viewport: {width: 1440, height: 900}}],
    ['android-chromium-emulated', chromium, devices['Pixel 7']],
    ['iphone-webkit-emulated', webkit, devices['iPhone 13']],
    ['windows-1920-chromium', chromium, {viewport: {width: 1920, height: 1080}}]
];

const delay = ms => new Promise(resolve => setTimeout(resolve, ms));
async function post(route) {
    const response = await fetch(origin + '/fixture/' + route, {method: 'POST'});
    assert.ok(response.ok, route);
}
const setState = state => post('better-quality/' + state);
const counts = async () => (await fetch(origin + '/fixture/better-quality')).json();

async function verify(browser, name, profile) {
    const page = await browser.newPage({...profile, reducedMotion: 'reduce'});
    page.setDefaultTimeout(22000);
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    const phone = profile.viewport.width < 721;
    const active = page.locator('.workspace [data-view-slot]:not([inert])').first();
    const row = id => active.locator(`[data-recording-id="${id}"]`);
    const badge = id => row(id).locator('.song-quality');
    const activity = page.locator('#music-activity');
    const activityButton = page.locator('#library-activity');
    const focus = async locator => assert.ok(await locator.evaluate(el => el === document.activeElement));
    const navigate = label => page.locator(`#music-navigation [aria-label="${label}"]`).first().dispatchEvent('click');
    // Rows off the screen are skipped until their first paint (content-visibility), and WebKit reads their text as empty until then.
    const painted = async locator => { const node = await locator.elementHandle(); await page.waitForFunction(el => el.innerText, node); };
    const openLibrary = async () => {
        await navigate('Your library');
        await badge('00000000001').waitFor();
        await painted(badge('00000000001'));
    };
    const openMenu = async id => {
        const opener = row(id).locator('.row-more');
        await opener.focus();
        await opener.press('Enter');
        const menu = row(id).locator('.song-menu');
        await menu.waitFor();
        return {opener, menu, action: menu.getByRole('button', {name: 'Better quality', exact: true})};
    };
    const closeMenu = async ({menu, opener}) => {
        await page.keyboard.press('Escape');
        await menu.waitFor({state: 'hidden'});
        await focus(opener);
    };
    const noOverflow = async () => assert.deepEqual(await page.evaluate(() => {
        const regions = [document.documentElement, document.querySelector('.workspace > main'),
            ...document.querySelectorAll('dialog[open], [data-view-slot]:not([inert]) .qp-songs')];
        return regions.filter(el => el && el.scrollWidth > el.clientWidth + 1).map(el => el.id || el.className);
    }), [], name);

    await setState('reset');
    await page.goto(origin);
    await page.locator('.hub-card.hub-music').click();
    await openLibrary();
    assert.equal(await badge('00000000001').innerText(), 'UHD');
    assert.equal(await badge('00000000001').getAttribute('aria-label'), 'Lossless FLAC');
    assert.equal(await badge('00000000002').innerText(), 'MP3 320');
    assert.equal(await badge('00000000002').getAttribute('aria-label'), 'Lossy MP3 320 kbps');
    assert.equal(await badge('00000000003').innerText(), 'YouTube');
    assert.equal(await badge('00000000011').count(), 0);
    assert.equal(await badge('00000000012').innerText(), 'HD');
    assert.equal(await badge('00000000012').getAttribute('aria-label'), 'Lossy Opus 128 kbps');
    assert.equal((await row('00000000002').boundingBox()).height, (await row('00000000011').boundingBox()).height);
    await noOverflow();
    await page.screenshot({path: path.join(screenshots, name + '-songs.png')});
    assert.equal((await counts()).reads, 0);

    await page.emulateMedia({reducedMotion: 'no-preference'});
    await page.evaluate(() => {
        const dialog = document.getElementById('music-activity');
        dialog.addEventListener('animationstart', event => { dialog.dataset.entryAnimation = event.animationName; }, {once: true});
    });
    await activityButton.click();
    await activity.getByText('No better quality requests.', {exact: true}).waitFor();
    await page.waitForFunction(() => /^popup-.*-in$/.test(document.getElementById('music-activity').dataset.entryAnimation));
    await page.keyboard.press('Escape');
    await activity.waitFor({state: 'hidden'});
    await focus(activityButton);
    await page.emulateMedia({reducedMotion: 'reduce'});

    const lossless = await openMenu('00000000001');
    assert.equal(await lossless.action.count(), 0);
    await closeMenu(lossless);
    for (const [id, message] of [
        ['00000000003', 'This recording is already lossless.'],
        ['00000000011', 'You can start 10 song upgrades every 24 hours. Try again later.'],
        ['00000000012', 'Family profiles are not enabled on this server.']
    ]) {
        const options = await openMenu(id);
        await options.action.press('Space');
        await options.menu.getByRole('alert').filter({hasText: message}).waitFor();
        await focus(options.action);
        await closeMenu(options);
    }

    if (phone) {
        await page.locator('#player-more').click();
        const details = page.locator('#player-options');
        await details.getByRole('button', {name: 'Better quality', exact: true}).waitFor();
        await details.getByRole('button', {name: 'Close player options'}).click();
        // The closed sheet hands the focus back; a key pressed before that would open it again.
        await details.waitFor({state: 'hidden'});
        await page.waitForFunction(() => document.activeElement?.id === 'player-more');
    }
    const options = await openMenu('00000000002');
    await options.action.press('Enter');
    await options.menu.getByText('Better quality request queued.', {exact: true}).waitFor();
    assert.equal(await options.action.getAttribute('aria-disabled'), 'true');
    await focus(options.action);
    await options.action.press('Space');
    assert.equal((await counts()).starts, 1);
    await page.screenshot({path: path.join(screenshots, name + '-options.png')});
    await closeMenu(options);

    await activityButton.click();
    await activity.getByText('Searching', {exact: true}).waitFor();
    const close = activity.getByRole('button', {name: 'Close activity'});
    await focus(close);
    assert.equal(await activity.evaluate(el => el.getAnimations().length), 0);
    await setState('downloading');
    await activity.getByText('Downloading 42 percent', {exact: true}).waitFor();
    await activity.getByText('Found a release', {exact: true}).waitFor();
    await activity.getByText('Swapping in', {exact: true}).waitFor();
    await activity.getByText(/^No release found\. Try again on /).waitFor();
    await activity.getByText('Failed: The download service is unavailable. Try again later.', {exact: true}).waitFor();
    await focus(close);
    await noOverflow();
    await page.screenshot({path: path.join(screenshots, name + '-activity.png')});

    if (phone) {
        await post('better-quality-visible/false');
        const backgroundReads = (await counts()).reads;
        await setState('done');
        await delay(15500);
        assert.equal((await counts()).reads, backgroundReads, name + ' should suspend polling in the background');
        await post('better-quality-visible/true');
        await activity.getByText('Done', {exact: true}).waitFor();
        await activity.getByText(/^Better quality ready: /).waitFor();
        await focus(close);
        await close.click();
    } else {
        await close.press('Enter');
        await activity.waitFor({state: 'hidden'});
        await setState('done');
        await page.locator('.fh-toast-stack').getByText(/^Better quality ready: /).waitFor();
    }
    await activity.waitFor({state: 'hidden'});
    await focus(activityButton);
    await badge('local-0123456789abcdef').waitFor();
    assert.equal(await badge('local-0123456789abcdef').innerText(), 'UHD');
    assert.equal(await badge('00000000002').count(), 0);
    if (name === 'windows-chromium') {
        const idleReads = (await counts()).reads;
        await delay(15500);
        assert.equal((await counts()).reads, idleReads, 'polling should stop when the sheet closes with no active jobs');
    }

    const updated = await openMenu('local-0123456789abcdef');
    assert.equal(await updated.action.count(), 0);
    await updated.menu.getByRole('button', {name: 'Add to queue', exact: true}).click();
    await updated.menu.waitFor({state: 'hidden'});
    if (phone) {
        await page.locator('#player-more').click();
        await page.locator('#sheet-queue').click();
    } else {
        await page.locator('#show-queue').click();
    }
    await page.locator('#queue [data-recording-id="00000000002"] .song-quality', {hasText: 'UHD'}).waitFor();
    await noOverflow();

    await navigate('Playlists');
    await page.locator('[data-playlist-key="fixture:mix0"]').click();
    await active.locator('.playlist-song-list [data-recording-id="local-0123456789abcdef"] .song-quality').waitFor();
    await noOverflow();
    await navigate('Home');
    await page.getByRole('button', {name: 'Open Evening Signals by North Atlas', exact: true}).click();
    await active.locator('.song-row .song-quality').first().waitFor();
    await noOverflow();
    await navigate('Home');
    await page.locator('#open-quick-play').click();
    // Quick play starts in automatic mode with no genre buttons; its first songs already show their quality.
    await page.locator('[data-qp-tracks] .song-quality').first().waitFor();
    await noOverflow();
    await navigate('Home');
    await page.locator('#open-quick-play').waitFor();
    if (phone) {
        await page.locator('#music-navigation [aria-label="Search"]').click();
        await page.locator('.workspace[data-app-view="Search"]').waitFor();
    }
    const search = page.getByRole('searchbox', {name: 'Song or artist'});
    await search.fill('Quality search track');
    await page.locator('#clear-search').waitFor();
    await search.press('Enter');
    const result = page.locator('#results [data-recording-id="12345678901"]');
    await result.getByRole('button', {name: 'Play Quality search track', exact: true}).waitFor();
    await result.scrollIntoViewIfNeeded();
    const searchBadge = result.getByRole('img', {name: 'Lossy Opus 128 kbps', exact: true});
    await searchBadge.waitFor();
    await painted(searchBadge);
    const rendering = await searchBadge.evaluate(node => ({
        text: node.textContent, paintedText: node.innerText, box: node.getBoundingClientRect().toJSON()
    }));
    assert.equal(rendering.paintedText, 'HD', `${name} ${JSON.stringify(rendering)}`);
    await noOverflow();
    assert.deepEqual(errors, [], name);
}

(async () => {
    await fs.mkdir(screenshots, {recursive: true});
    await post('startup/better-quality');
    try {
        for (const [name, engine, {defaultBrowserType, ...profile}] of profiles) {
            const browser = await engine.launch({headless: true});
            try { await verify(browser, name, profile); }
            finally { await browser.close(); }
            console.log(name + ' passed');
        }
    } finally {
        await setState('reset');
        await post('startup/none');
    }
})().catch(error => { console.error(error); process.exitCode = 1; });
