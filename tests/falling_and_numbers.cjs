// Falling tiles in Topple and numbers on barriers in Shapes, on hard boards since 2027 (owner, 29 Dec 2026), on the four default profiles.
// Topple: a tile drops once the block has left it, no longer holds the block, comes back with a new start and lies in the gold way.
// Shapes: a number turns green when right and red when wrong, and a full board with a wrong number says so. The start of a profile's
// name as an argument runs that one alone; NEW_CAPTURE keeps screenshots.
const assert = require('node:assert/strict');
const path = require('node:path');
const root = path.resolve(__dirname, '..');
const {chromium, webkit, devices} = require(require.resolve('playwright', {paths: [root, path.resolve(root, '../agent-dock')]}));
const {origin, runWithFixture, fixturePage} = require('./music_popup_unification.cjs');
const capture = process.env.NEW_CAPTURE;
const KEYS = ['ArrowUp', 'ArrowRight', 'ArrowDown', 'ArrowLeft'];
const profiles = [
    ['windows-chromium', chromium, {viewport: {width: 1280, height: 720}, colorScheme: 'dark'}],
    ['mac-webkit', webkit, {viewport: {width: 1280, height: 800}, colorScheme: 'light', reducedMotion: 'reduce'}],
    ['android-chromium', chromium, {...devices['Pixel 7'], viewport: {width: 360, height: 700}, colorScheme: 'light'}],
    ['iphone-webkit', webkit, {...devices['iPhone 13'], colorScheme: 'dark'}],
];

async function topple(page, name, open, shot) {
    const today = await (await page.request.get(origin + '/fixture/topple/today')).json();
    assert.ok(today.level === 'Hard' && today.best >= 28 && today.best <= 35, `${name}: a hard board of ${today.best} moves`);
    const falling = [...today.floor.join('')].flatMap((kind, at) => kind === 'v' ? [at] : []), columns = today.floor[0].length;
    assert.ok(falling.length >= 2, name + ': the board has falling tiles');
    await open('topple');
    const board = page.locator('.tp-board'), rows = page.locator('#tp-floor li');
    const at = place => page.waitForFunction(place => document.querySelector('.tp-board')?.dataset.at === place, place.join(',')).catch(async () => assert.fail(`${name}: at ${await board.getAttribute('data-at')}, not ${place}`));
    const named = async () => (await rows.allTextContents()).join(' ').split('falling tile').length - 1;
    const under = ([row, column, lie]) => [row * columns + column, ...lie === 1 ? [row * columns + column + 1] : lie === 2 ? [(row + 1) * columns + column] : []];
    await at(today.start);
    assert.equal(await named(), falling.length, name + ': the falling tiles are named');
    await page.waitForTimeout(700);
    await shot('topple-1-start');
    // The first falling tile on the way, and the move that leaves it.
    const enters = today.places.findIndex(place => under(place).some(tile => falling.includes(tile)));
    assert.ok(enters >= 0, name + ': the way takes a falling tile');
    const go = async (from, to) => { for (let step = from; step <= to; step++) { await page.keyboard.press(KEYS[today.path[step]]); if (step % 5 === 4 || step === to) await at(today.places[step]); } };
    await go(0, enters);
    assert.equal(await board.getAttribute('data-gone'), '0', name + ': the tile fell under the block');
    await go(enters + 1, enters + 1);
    await page.waitForFunction(() => document.querySelector('.tp-board').dataset.gone !== '0');
    await page.locator('.sd-status').getByText('The tile behind the block fell.').waitFor({state: 'attached'});
    await page.waitForTimeout(500);
    assert.ok(await named() < falling.length, name + ': the fallen tile is still named');
    await shot('topple-2-fallen');
    // A new start brings it back; the whole way ends in gold.
    await page.locator('#tp-over').click();
    await page.waitForFunction(() => document.querySelector('.tp-board').dataset.gone === '0');
    assert.equal(await named(), falling.length, name + ': the tiles are back');
    await board.focus();
    await go(0, today.path.length - 2);
    await page.keyboard.press(KEYS[today.path.at(-1)]);
    await page.waitForFunction(() => document.activeElement?.id === 'tp-done-title');
    assert.equal(await page.locator('.topple').getAttribute('data-fewest') !== null, true, name + ': solved in the fewest moves');
    await page.waitForTimeout(2600);
    await shot('topple-3-gold');
    await page.locator('#tp-help-open').click();
    await page.getByRole('dialog', {name: 'How to play'}).getByText('Falling tile: drops away once the block has left it').waitFor();
    await page.waitForTimeout(300);
    await shot('topple-4-help');
}

async function shapes(page, name, open, shot) {
    const today = await (await page.request.get(origin + '/fixture/shapes/today')).json();
    assert.ok(today.level === 'Hard' && today.pieces.length === 9 && today.numbers.length >= 2 && today.miscounted, name + ': a hard board with numbers');
    await open('shapes');
    const screen = page.locator('.shapes');
    const cell = ([row, column]) => screen.locator(`.sh-cell[data-row="${row}"][data-col="${column}"]`), piece = id => screen.locator(`.sh-piece[data-piece="${id}"]`);
    const shape = cells => { const top = Math.min(...cells.map(([row]) => row)), left = Math.min(...cells.map(([, column]) => column)); return cells.map(([row, column]) => [row - top, column - left].join(',')).sort().join(';'); };
    const corner = at => [Math.min(...at.cells.map(([row]) => row)), Math.min(...at.cells.map(([, column]) => column))];
    const lies = async (id, at) => (await piece(id).getAttribute('data-cells')).split(';').sort().join(';') === shape(at.cells)
        && (!at.dot || await piece(id).getAttribute('data-dot') === [at.dot[0] - corner(at)[0], at.dot[1] - corner(at)[1]].join(','));
    const put = async (id, at) => {
        await piece(id).click();
        await page.waitForFunction(id => document.querySelector(`.sh-piece[data-piece="${id}"]`)?.getAttribute('aria-pressed') === 'true', id);
        for (const label of ['Turn', 'Turn', 'Turn', 'Flip', 'Turn', 'Turn', 'Turn']) {
            if (await lies(id, at)) break;
            const before = await piece(id).locator('.sh-shape').elementHandle();
            await screen.getByRole('button', {name: label, exact: true}).click();
            await page.waitForFunction(shape => !shape.isConnected, before);
        }
        await cell(at.held).click();
        await page.waitForFunction(([cells, id]) => cells.every(([row, column]) => document.querySelector(`.sh-cell[data-row="${row}"][data-col="${column}"]`)?.dataset.piece === String(id)), [at.cells, id])
            .catch(() => assert.fail(`${name}: piece ${id + 1} is not where it should be`));
    };
    const numbers = () => screen.locator('.sh-number').evaluateAll(cells => cells.map(cell => [cell.textContent, cell.classList.contains('sh-number-right') ? 'right' : cell.classList.contains('sh-number-wrong') ? 'wrong' : '']));
    await page.waitForTimeout(700);
    assert.deepEqual((await numbers()).map(([number]) => Number(number)), today.numbers.map(number => number.count), name + ': the numbers show');
    assert.ok((await numbers()).every(([, state]) => state === ''), name + ': no number is judged on an empty board');
    // Every piece down with a wrong number: red, and the reason where the pieces were.
    for (const [id, at] of today.miscounted.entries()) await put(id, at);
    await screen.locator('.sh-wait').getByText('Every piece is down, but a number is wrong.').waitFor();
    assert.ok((await numbers()).some(([, state]) => state === 'wrong') && await screen.locator('.sh-done').count() === 0, name + ': a wrong number was taken');
    await page.waitForTimeout(400);
    await shot('shapes-1-wrong');
    await screen.getByRole('button', {name: 'Clear all', exact: true}).click();
    await page.waitForFunction(() => document.querySelectorAll('.sh-piece').length === 9);
    for (const [id, at] of today.pieces.entries()) {
        await put(id, at);
        if (id === today.pieces.length - 2) { await page.waitForTimeout(400); await shot('shapes-2-nearly'); }
    }
    await page.waitForFunction(() => document.activeElement?.id === 'sh-done-title');
    assert.ok((await numbers()).every(([, state]) => state === 'right'), name + ': every number is right');
    await page.waitForTimeout(1200);
    await shot('shapes-3-solved');
}

async function check(name, engine, options) {
    const browser = await engine.launch();
    try {
        const page = await fixturePage(browser, options), errors = [];
        page.setDefaultTimeout(9000);
        page.on('pageerror', error => errors.push(error.message));
        for (const url of ['/fixture/startup/default', '/fixture/fitness/reset', '/fixture/preferences/forget/shapes-', '/fixture/preferences/forget/topple-', '/fixture/word-families/time?utc=' + encodeURIComponent('2027-01-09T10:00:00Z')]) await page.request.post(origin + url);
        const open = async game => {
            await page.goto(origin);
            await page.getByRole('button', {name: /^Games\b/}).first().click();
            await page.locator('#game-' + game).click();
        };
        const shot = async label => { if (capture) await page.screenshot({path: path.join(capture, `${name}-${label}.png`)}); };
        await topple(page, name, open, shot);
        await shapes(page, name, open, shot);
        assert.deepEqual(errors, [], name + ': page errors');
        console.log(name + ': falling tiles and numbers passed');
    } finally { await browser.close(); }
}

runWithFixture(async () => {
    const only = process.argv[2] ?? '';
    for (const profile of profiles) if (profile[0].startsWith(only)) await check(...profile);
}).catch(error => { console.error(error); process.exitCode = 1; });
