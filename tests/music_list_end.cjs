// After the last song of any list the music goes on with similar songs (24 Dec 2026: "Recently played" on Home holds six songs,
// and the music stopped after the sixth). Next pressed before they are here, the end of a song, the heading in the queue, repeat,
// and a playlist whose songs are still being prepared, on the four default profiles. LIST_END_CAPTURE keeps screenshots.
const assert = require('node:assert/strict');
const path = require('node:path');
const root = path.resolve(__dirname, '..');
const {chromium, webkit, devices} = require(require.resolve('playwright', {paths: [root, path.resolve(root, '../agent-dock')]}));
const address = new URL(process.env.POPUP_URL || 'http://127.0.0.1:38869');
assert.ok(['localhost', '127.0.0.1', '[::1]'].includes(address.hostname), 'Use a loopback music fixture');
const origin = address.origin;
const capture = process.env.LIST_END_CAPTURE;
const heading = process.env.FAMILYHUB_LANGUAGE === 'hu' ? 'Hasonló dalok' : 'Similar songs';
const profiles = [
    ['windows-chromium', chromium, {viewport: {width: 1280, height: 800}}],
    ['mac-webkit', webkit, {viewport: {width: 1280, height: 800}, deviceScaleFactor: 2}],
    ['android-chromium', chromium, devices['Pixel 7']],
    ['iphone-webkit', webkit, devices['iPhone 13']],
].filter(([name]) => !process.argv[2] || name.startsWith(process.argv[2]));

async function open(browser, options, scenario) {
    const page = await browser.newPage({...options, colorScheme: 'dark', reducedMotion: 'reduce'});
    await page.route('**/*', route => new URL(route.request().url()).origin === origin ? route.continue() : route.abort());
    page.setDefaultTimeout(10000);
    const phone = !!options.isMobile;
    const press = async node => { if (phone) await node.tap(); else await node.click(); };
    const post = async address => assert.ok((await page.request.post(origin + '/fixture/' + address)).ok(), address);
    await post('startup/' + scenario);
    await page.goto(origin);
    await press(page.locator('.hub-card.hub-music'));
    await page.waitForFunction(() => document.body.dataset.view === 'home');
    const ui = {
        page, press, post,
        next: page.locator('#play + button'),
        // Phones keep repeat among the player's options.
        repeat: async () => {
            if (phone && !await page.locator('#sheet-repeat-toggle').isVisible()) await press(page.locator('#player-more'));
            await press(page.locator(phone ? '#sheet-repeat-toggle' : '#repeat-toggle'));
        },
        // The title changes while the song is still being prepared; only a song that plays can end.
        playing: title => page.waitForFunction(title => document.querySelector('#now-title')?.textContent.trim() === title
            && document.querySelector('#play').getAttribute('aria-busy') === 'false', title),
        // A phone's mini player opens the whole player first; the queue is in there.
        expand: async () => { if (phone && !await page.locator('#player-collapse').isVisible()) await press(page.locator('#show-queue')); },
        queue: async () => {
            await ui.expand();
            await press(page.locator(phone ? '#player-queue' : '#show-queue'));
            await page.locator('.workspace[data-app-view="Queue"] #content').waitFor();
        },
        // The queue as the listener reads it: titles, with the heading in brackets.
        list: () => page.locator('#queue').evaluate(list => [...list.children].map(node => node.matches('h2') ? `[${node.textContent.trim()}]`
            : node.querySelector('.song-text strong').textContent.trim())),
        until: async (done, what) => {
            for (let i = 0; i < 40; i++) { if (await done()) return; await page.waitForTimeout(150); }
            assert.fail(what + ': ' + JSON.stringify(await ui.list().catch(() => null)));
        },
    };
    return ui;
}

async function check(name, browser, options) {
    // The last of the recently played songs, as the owner played it, and Next before the similar songs are here.
    let ui = await open(browser, options, 'similar-list');
    let {page, press, post} = ui;
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    await press(page.locator('#home-recent-shelf .home-card').last());
    await ui.playing('Soft Focus');
    await ui.expand();
    await press(ui.next);
    await page.waitForTimeout(500);
    await ui.playing('Soft Focus');
    await post('similar-release');
    await ui.playing('Endless 0');
    await post('song-end');
    await ui.playing('Endless 1');
    await ui.queue();
    const similar = Array.from({length: 6}, (_, i) => 'Endless ' + i);
    await ui.until(async () => (await ui.list()).length >= 8, `${name}: the similar songs are in the queue`);
    assert.deepEqual((await ui.list()).slice(0, 8), ['Soft Focus', `[${heading}]`, ...similar], name + ': the heading stands between the list and the similar songs');
    const layout = await page.evaluate(() => {
        const edge = node => node.getBoundingClientRect(), title = document.querySelector('.queue-similar-heading');
        const words = document.createRange(); words.selectNodeContents(title);
        return {scroll: document.documentElement.scrollWidth - document.documentElement.clientWidth, lines: words.getClientRects().length,
            inside: edge(title).left >= edge(title.parentElement).left - 1 && edge(title).right <= edge(title.parentElement).right + 1,
            above: edge(title).top - edge(title.previousElementSibling).bottom, below: edge(title.nextElementSibling).top - edge(title).bottom};
    });
    assert.ok(layout.scroll <= 0 && layout.lines === 1 && layout.inside && layout.above > layout.below && layout.below >= 0, name + ': ' + JSON.stringify(layout));
    if (capture) await page.screenshot({path: path.join(capture, name + '-queue.png')});
    // Six songs further on, every row shown is a similar one; the heading stays at the top.
    for (let i = 2; i < 6; i++) { await post('song-end'); await ui.playing('Endless ' + i); }
    await ui.until(async () => (await ui.list())[1] === 'Endless 2', `${name}: the queue moved on`);
    assert.equal((await ui.list())[0], `[${heading}]`, name + ': the heading left with the first similar song');
    assert.notEqual(await page.evaluate(() => document.activeElement.tagName), 'BODY', name + ': focus fell to the page');
    assert.deepEqual(errors, [], name);
    await page.close();

    // The whole list: its own songs first, and repeat gives the list back without the similar ones.
    ui = await open(browser, options, 'similar-list');
    ({page, press, post} = ui);
    await post('similar-release');
    await press(page.locator('#home-recent-shelf .home-card').first());
    await ui.playing('First Light');
    await ui.queue();
    const own = ['First Light', 'City Lights', 'Afterglow', 'Northbound', 'Passing Clouds', 'Soft Focus'];
    await page.waitForTimeout(800);
    assert.deepEqual(await ui.list(), own, name + ': similar songs came long before the end of the list');
    for (const title of own.slice(1, 3)) { await post('song-end'); await ui.playing(title); }
    await ui.until(async () => (await ui.list())[6] === `[${heading}]`, `${name}: similar songs follow the list`);
    assert.deepEqual((await ui.list()).slice(0, 6), own, name);
    await ui.repeat();
    await ui.until(async () => (await ui.list()).length === 6, `${name}: repeat gives the list back`);
    await ui.repeat(); await ui.repeat();
    await ui.until(async () => (await ui.list())[6] === `[${heading}]`, `${name}: without repeat the list goes on again`);
    await page.close();

    // A playlist whose songs are still being prepared: Next, pause and play do not stop them from joining.
    ui = await open(browser, options, 'playlist-follow');
    ({page, press, post} = ui);
    await press(page.locator('#home-playlists-shelf .home-card').first());
    await page.locator('#play-playlist').waitFor();
    await press(page.locator('#play-playlist'));
    await ui.playing('First Light');
    await ui.expand();
    await press(ui.next);
    await post('playlist-step/1');
    await ui.playing('Second Track');
    await press(page.locator('#play')); await press(page.locator('#play'));
    await post('playlist-step/2');
    await ui.queue();
    await ui.until(async () => (await ui.list()).join() === 'First Light,Second Track,Third Track', `${name}: the rest of the playlist joins`);
    await page.close();
    console.log(name, 'goes on after the end of a list');
}

(async () => {
    for (const [name, engine, options] of profiles) {
        const browser = await engine.launch();
        try { await check(name, browser, options); } finally { await browser.close(); }
    }
})().catch(error => { console.error(error); process.exitCode = 1; });
