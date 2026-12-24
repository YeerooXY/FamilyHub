// The order chosen in a playlist stays until it is changed there (24 Dec 2026: every visit went back to the playlist's own
// order). Two playlists with their own orders, leaving, coming back and starting the app again, the third press that gives the
// playlist's own order back, adding the playlist to the queue as it is shown, and the orders of the playlists and the albums, on
// the four default profiles. ORDER_CAPTURE keeps screenshots.
const assert = require('node:assert/strict');
const path = require('node:path');
const root = path.resolve(__dirname, '..');
const {chromium, webkit, devices} = require(require.resolve('playwright', {paths: [root, path.resolve(root, '../agent-dock')]}));
const address = new URL(process.env.POPUP_URL || 'http://127.0.0.1:38869');
assert.ok(['localhost', '127.0.0.1', '[::1]'].includes(address.hostname), 'Use a loopback music fixture');
const origin = address.origin;
const capture = process.env.ORDER_CAPTURE;
const profiles = [
    ['windows-chromium', chromium, {viewport: {width: 1280, height: 800}}],
    ['mac-webkit', webkit, {viewport: {width: 1280, height: 800}, deviceScaleFactor: 2}],
    ['android-chromium', chromium, devices['Pixel 7']],
    ['iphone-webkit', webkit, devices['iPhone 13']],
].filter(([name]) => !process.argv[2] || name.startsWith(process.argv[2]));

async function check(name, browser, options) {
    const page = await browser.newPage({...options, colorScheme: 'dark', reducedMotion: 'reduce'});
    await page.route('**/*', route => new URL(route.request().url()).origin === origin ? route.continue() : route.abort());
    page.setDefaultTimeout(10000);
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    const press = async node => { if (options.isMobile) await node.tap(); else await node.click(); };
    const shot = async label => { if (capture) await page.screenshot({path: path.join(capture, `${name}-${label}.png`)}); };
    const list = async () => {
        await press(page.getByRole('button', {name: /^(Playlists|Lejátszási listák)$/}).first());
        await page.locator('#playlist-sort').waitFor();
    };
    const enter = async () => {
        await page.goto(origin);
        await press(page.locator('.hub-card.hub-music'));
        await page.waitForFunction(() => document.body.dataset.view === 'home');
        await list();
        if (options.isMobile) assert.deepEqual(await page.locator('.sidebar .nav-label:visible').evaluateAll(labels => labels.filter(label => {
            const words = document.createRange(); words.selectNodeContents(label);
            return words.getClientRects().length !== 1 || label.getBoundingClientRect().bottom > document.documentElement.clientHeight;
        }).map(label => label.textContent)), [], name + ': the names in the bottom row stay on one line');
    };
    const play = async title => {
        await press(page.locator('#play-playlist'));
        await page.waitForFunction(title => document.querySelector('#now-title').textContent.trim() === title
            && document.querySelector('#play').getAttribute('aria-busy') === 'false', title);
    };
    const card = id => page.locator(`.playlist-card[data-playlist-key="fixture:${id}"]`);
    const open = async id => { await press(card(id)); await page.locator('.playlist-song-list .song-row').first().waitFor(); };
    const leave = async () => { await press(page.locator('.playlist-back')); await card('mix0').waitFor(); };
    const texts = rows => page.locator(rows).evaluateAll(nodes => nodes.map(node => node.textContent.trim()));
    const titles = () => texts('.playlist-song-list .song-text strong');
    const header = column => page.locator(`button[data-sort="${column}"]`);
    // The rows and the mark on the heading: one column shows an arrow, or none in the playlist's own order.
    const shows = async (column, direction, rows, what) => {
        await page.waitForFunction(([column, direction]) => {
            const marked = [...document.querySelectorAll('button[data-sort][data-direction]')].map(node => node.dataset.sort + ' ' + node.dataset.direction);
            return marked.join() === (column ? column + ' ' + direction : '');
        }, [column, direction]).catch(() => {});
        const marked = await page.locator('button[data-sort][data-direction]').evaluateAll(nodes => nodes.map(node => node.dataset.sort + ' ' + node.dataset.direction));
        assert.deepEqual(marked, column ? [column + ' ' + direction] : [], `${name}: ${what}`);
        assert.deepEqual(await titles(), rows, `${name}: ${what}`);
    };
    try {
        assert.ok((await page.request.post(origin + '/fixture/startup/default')).ok());
        await enter();
        await open('mix0');
        const own = await titles();
        const sorted = [...own].sort((a, b) => a.localeCompare(b));
        assert.ok(own.length === 4 && own.join() !== sorted.join(), 'the fixture playlist has an order of its own');
        await shows(null, null, own, 'a playlist starts in its own order');
        await press(header('Title'));
        await shows('Title', 'ascending', sorted, 'Title sorts the songs');
        await shot('1-title');
        await leave();
        await open('mix0');
        await shows('Title', 'ascending', sorted, 'the order stays after leaving the playlist');

        // Every playlist keeps its own order.
        await leave();
        await open('mix1');
        const other = await titles();
        await shows(null, null, other, 'another playlist has its own order');
        const added = header('Date added');
        await added.scrollIntoViewIfNeeded();
        await press(added); await press(added);
        await page.waitForFunction(() => document.querySelector('button[data-sort="Date added"]').dataset.direction === 'descending');
        const latest = await titles();
        await leave();
        await open('mix0');
        await shows('Title', 'ascending', sorted, 'each playlist keeps its order');

        // Playing starts with the first song shown.
        await play(sorted[0]);
        await shot('2-playing');
        await leave();

        // Started again, the app still knows both orders.
        await enter();
        await open('mix1');
        await shows('Date added', 'descending', latest, 'the order stays after a restart');
        await leave();
        await open('mix0');
        await shows('Title', 'ascending', sorted, 'the order stays after a restart');
        await header('Title').scrollIntoViewIfNeeded();
        await press(header('Title'));
        await shows('Title', 'descending', [...sorted].reverse(), 'the second press turns the order round');

        // Added to another list's queue, the songs keep the order that shows.
        await leave();
        await open('mix3');
        const playing = (await titles())[0];
        await play(playing);
        await leave();
        await open('mix0');
        await press(page.locator('#playlist-menu-toggle'));
        await press(page.locator('#queue-playlist'));
        await page.locator('#playlist-options').waitFor({state: 'hidden'});
        await press(page.locator(options.isMobile ? '#player-more' : '#show-queue'));
        if (options.isMobile) await press(page.locator('#sheet-queue'));
        await page.locator('.workspace[data-app-view="Queue"] #content').waitFor();
        await page.waitForFunction(() => document.querySelectorAll('#queue .song-row').length > 4);
        assert.deepEqual((await texts('#queue .song-text strong')).slice(0, 5), [playing, ...[...sorted].reverse()], name + ': the playlist is queued in the order it shows');

        // The third press gives the playlist's own order back, and that stays too.
        await list();
        await open('mix0');
        await header('Title').scrollIntoViewIfNeeded();
        await press(header('Title'));
        await shows(null, null, own, 'the third press gives the own order back');
        await leave();
        await open('mix0');
        await shows(null, null, own, 'the own order stays');
        await leave();

        // The playlists and the albums keep their orders as well, each their own.
        const sortBy = async index => {
            await press(page.locator('#playlist-sort'));
            await press(page.locator('#playlist-sort-options > button').nth(index));
            await page.locator('#playlist-sort-options').waitFor({state: 'hidden'});
        };
        const chosen = async () => (await page.locator('#playlist-sort > span').textContent()).trim();
        const orderIs = async (order, what) => {
            await page.waitForFunction(order => document.querySelector('#playlist-sort > span').textContent.trim() === order, order).catch(() => {});
            assert.equal(await chosen(), order, `${name}: ${what}`);
        };
        const albums = async () => {
            await press(page.locator('.playlist-filters button').last());
            await page.locator('.albums-collection').first().waitFor();
        };
        const cards = () => texts('.playlist-card[data-playlist-key] strong');
        const recent = await chosen(), before = await cards();
        await sortBy(1);
        await page.waitForFunction(recent => document.querySelector('#playlist-sort > span').textContent.trim() !== recent, recent);
        const alphabetical = await chosen(), names = await cards();
        assert.notDeepEqual(names, before, name + ': the playlists changed their order');
        await albums();
        await orderIs(alphabetical, 'albums start in alphabetical order');
        await sortBy(2);
        const artist = await chosen();
        await press(page.locator('#playlist-filter-all'));
        await orderIs(alphabetical, 'the albums have an order of their own');
        await enter();
        await orderIs(alphabetical, 'the order of the playlists stays after a restart');
        assert.deepEqual(await cards(), names, name + ': the playlists are in that order');
        await shot('3-playlists');
        await albums();
        await orderIs(artist, 'the order of the albums stays after a restart');
        assert.deepEqual(errors, [], name);
    } finally { await page.close(); }
    console.log(name, 'keeps the chosen orders');
}

(async () => {
    for (const [name, engine, options] of profiles) {
        const browser = await engine.launch();
        try { await check(name, browser, options); } finally { await browser.close(); }
    }
})().catch(error => { console.error(error); process.exitCode = 1; });
