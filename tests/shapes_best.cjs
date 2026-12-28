// A new best time in Shapes (29 Dec 2026): the time in gold against the old best, paper that takes no presses, and the gold again after
// the app was closed. PROFILE=<name> runs one alone, SHOTS=<folder> saves pictures.
const assert = require('node:assert/strict');
const path = require('node:path');
const root = path.resolve(__dirname, '..');
const {chromium, webkit, devices} = require(require.resolve('playwright', {paths: [root, path.resolve(root, '../agent-dock')]}));
const {origin, runWithFixture, fixturePage} = require('./music_popup_unification.cjs');
const profiles = [
    ['windows', chromium, {viewport: {width: 1280, height: 720}, colorScheme: 'dark'}], ['mac', webkit, {viewport: {width: 1280, height: 800}, colorScheme: 'light'}],
    ['android', chromium, {...devices['Pixel 7'], colorScheme: 'dark'}], ['small', chromium, {...devices['Pixel 7'], viewport: {width: 360, height: 640}, colorScheme: 'light'}],
    ['iphone', webkit, {...devices['iPhone 13'], colorScheme: 'light'}], ['side', chromium, {...devices['Pixel 7'], viewport: {width: 750, height: 342}, colorScheme: 'dark'}],
];

async function check(name, engine, options) {
    const browser = await engine.launch();
    try {
        const page = await fixturePage(browser, options), errors = [];
        page.on('pageerror', error => errors.push(error.message));
        const shot = what => process.env.SHOTS ? page.screenshot({path: path.join(process.env.SHOTS, `shapes-${name}-${what}.png`)}) : null;
        const post = url => page.request.post(origin + url);
        for (const url of ['startup/default', 'fitness/reset', 'preferences/forget/shapes-', 'word-families/time?utc=' + encodeURIComponent('2026-12-19T10:00:00Z'), 'shapes/solve/june/0', 'shapes/solve/fixture/7']) await post('/fixture/' + url);
        const today = await (await page.request.get(origin + '/fixture/shapes/today')).json();
        await page.goto(origin);
        const open = async () => {
            await page.getByRole('button', {name: /^Games\b/}).click();
            await page.getByRole('button', {name: /^Shapes\b/}).click();
            await page.waitForFunction(count => document.querySelectorAll('.sh-cell').length === count, today.rows * today.columns);
        };
        await open();
        // Each piece is picked, turned and flipped to its answer, and put down, faster than the 3 seconds a piece of last week's board.
        for (const [index, piece] of today.pieces.entries()) {
            await page.locator(`.sh-piece[data-piece="${index}"]`).click();
            if (piece.orientation >= 4) await page.keyboard.press('f');
            for (let turn = 0; turn < piece.orientation % 4; turn++) await page.keyboard.press('r');
            const [row, column] = piece.held;
            await page.waitForTimeout(60);
            await page.locator(`.sh-cell[data-row="${row}"][data-col="${column}"]`).click();
        }
        await page.locator('.shapes[data-best]').waitFor({timeout: 5000}).catch(async error => { await shot('stuck'); throw error; });
        await page.waitForTimeout(650);
        await shot('best-1');
        assert.equal(await page.locator('.sd-confetti').evaluate(node => getComputedStyle(node).pointerEvents), 'none');
        await page.waitForTimeout(2600);
        await shot('best');
        const seconds = text => text.split(':').reduce((sum, part) => sum * 60 + Number(part), 0);
        const read = () => page.evaluate(() => {
            const box = node => node.getBoundingClientRect(), done = document.querySelector('.sh-done'), parts = [...done.querySelectorAll('p, .sd-primary')].filter(node => node.offsetParent).map(box), board = box(document.querySelector('.sh-board'));
            return {title: document.querySelector('#sh-done-title').textContent, note: document.querySelector('.sd-done-note').textContent, focus: document.activeElement.id, wide: document.documentElement.scrollWidth - document.documentElement.clientWidth,
                inside: parts.every(part => part.left >= 0 && part.right <= innerWidth && part.bottom <= innerHeight + .5), clear: parts.every(part => part.top >= board.bottom - 1 || part.left >= board.right - 1), over: getComputedStyle(done).overflowY === 'auto' ? done.scrollHeight - done.clientHeight : Math.max(...parts.map(part => part.bottom)) - box(done).bottom};
        });
        const best = await read(), [, time] = best.title.match(/^New best time (\d+:\d\d)$/) ?? assert.fail(name + ': ' + best.title), [, old, faster] = best.note.match(/^Best before (\d+:\d\d), faster by (\d+:\d\d)$/) ?? assert.fail(name + ': ' + best.note);
        assert.equal(seconds(old) - seconds(time), seconds(faster));
        assert.equal(best.focus, 'sh-done-title');
        assert.ok(best.inside && best.clear && best.wide <= 0 && best.over <= 1, `${name}: ${JSON.stringify(best)}`);
        await page.goto(origin);
        await open();
        await page.locator('.shapes[data-best]').waitFor();
        assert.equal(await page.locator('.sh-celebrate').count(), 0, name + ': the ending plays only once');
        assert.deepEqual(errors, []);
        console.log('ok', name, time, 'before', old);
    } finally { await browser.close(); }
}

runWithFixture(async () => {
    for (const [name, engine, options] of profiles) if (!process.env.PROFILE || name === process.env.PROFILE) await check(name, engine, options);
}).catch(error => { console.error(error); process.exitCode = 1; });
