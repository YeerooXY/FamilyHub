// The large boards of Shapes and Topple, hard from 26 to 31 December 2026 and impossible since (owner, 24 and 29 Dec 2026), on the four default browser profiles.
// Shapes: eleven pieces, rings and dots, a ring that lights up and fills, every piece down with a ring still empty, the one solution, looking
// back at it, and a new hard board. Topple: at least forty moves and a pair of lifts. FAMILYHUB_LANGUAGE=hu runs it in Hungarian.
// The start of a profile's name as an argument runs that one alone; HARD_CAPTURE keeps screenshots.
const assert = require('node:assert/strict');
const path = require('node:path');
const root = path.resolve(__dirname, '..');
const {chromium, webkit, devices} = require(require.resolve('playwright', {paths: [root, path.resolve(root, '../agent-dock')]}));
const {origin, runWithFixture, fixturePage} = require('./music_popup_unification.cjs');
const capture = process.env.HARD_CAPTURE;
const texts = process.env.FAMILYHUB_LANGUAGE === 'hu' ? require('../clients/FamilyHub.App/wwwroot/strings.hu.json') : {};
const t = (key, ...values) => (texts[key] ?? key).replace(/\{(\d)\}/g, (_, at) => values[at]);
const KEYS = ['ArrowUp', 'ArrowRight', 'ArrowDown', 'ArrowLeft'];

const profiles = [
    ['windows-chromium', chromium, {viewport: {width: 1280, height: 720}}, 'no-preference'],
    ['mac-webkit', webkit, {viewport: {width: 1280, height: 800}, deviceScaleFactor: 2}, 'reduce'],
    ['android-chromium', chromium, {...devices['Pixel 7'], viewport: {width: 360, height: 700}}, 'no-preference'],
    ['iphone-webkit', webkit, devices['iPhone 13'], 'reduce'],
];

async function shapes(page, name, {options, shot, open, fits}) {
    const today = await (await page.request.get(origin + '/fixture/shapes/today')).json();
    assert.ok(today.level === 'Hard' && today.rings.length >= 2 && today.pieces.length === 11 && today.rows === 7 && today.columns === 8, name + ': a hard board with rings');
    await open('shapes');
    const screen = page.locator('.shapes'), status = screen.locator('.sd-status');
    const cell = ([row, column]) => screen.locator(`.sh-cell[data-row="${row}"][data-col="${column}"]`), piece = id => screen.locator(`.sh-piece[data-piece="${id}"]`);
    const button = label => screen.getByRole('button', {name: t(label), exact: true});
    await page.waitForFunction(() => document.querySelectorAll('.sh-cell').length === 56);
    await page.waitForTimeout(700);
    await fits('the board');
    assert.equal(await screen.locator('.sh-piece').count(), 11, name + ': eleven pieces');
    assert.ok(await page.evaluate(() => { const tray = document.querySelector('.sh-tray'); return tray.scrollHeight <= tray.clientHeight + 1; }), name + ': the tray cuts pieces off');
    assert.ok((await cell([0, 0]).boundingBox()).width >= 28, name + ': squares are too small');
    assert.deepEqual(await page.evaluate(() => [...document.querySelectorAll('.sh-ring')].map(ring => ring.dataset.row + ',' + ring.dataset.col).sort()), today.rings.map(String).sort(), name + ': rings are on their squares');
    const note = screen.locator('.sh-note');
    assert.equal(await note.textContent(), t('Put two dots next to each ring.'));
    const dotted = today.pieces.flatMap((one, id) => one.dot ? [id] : []);
    assert.deepEqual(await screen.locator('.sh-piece:has(i.sh-dot)').evaluateAll(all => all.map(one => Number(one.dataset.piece)).sort((a, b) => a - b)), dotted, name + ': the dotted pieces');
    await shot('shapes-1-start');
    if (name === 'android-chromium') { // On its side the board stands beside the tray, large enough to play on.
        const upright = page.viewportSize();
        await page.setViewportSize({width: 750, height: 342});
        await page.waitForTimeout(500);
        await fits('the board on a phone on its side');
        assert.ok((await cell([0, 0]).boundingBox()).width >= 26, name + ': squares are too small on a phone on its side');
        assert.ok(await page.evaluate(() => { const tray = document.querySelector('.sh-tray'); return tray.scrollHeight <= tray.clientHeight + 1; }), name + ': the tray cuts pieces off on a phone on its side');
        await shot('shapes-1-side');
        await page.setViewportSize(upright);
        await page.waitForTimeout(500);
    }

    // Turns a picked piece as the solution has it, and puts it down by tapping its square.
    const shape = cells => { const top = Math.min(...cells.map(([row]) => row)), left = Math.min(...cells.map(([, column]) => column)); return cells.map(([row, column]) => [row - top, column - left].join(',')).sort().join(';'); };
    const lies = async (id, at) => (await piece(id).getAttribute('data-cells')).split(';').sort().join(';') === shape(at.cells)
        && (!at.dot || await piece(id).getAttribute('data-dot') === [at.dot[0] - Math.min(...at.cells.map(([row]) => row)), at.dot[1] - Math.min(...at.cells.map(([, column]) => column))].join(','));
    const pick = async (id, at) => {
        await piece(id).click();
        await page.waitForFunction(id => document.querySelector(`.sh-piece[data-piece="${id}"]`)?.getAttribute('aria-pressed') === 'true', id);
        for (const label of ['', 'Turn', 'Turn', 'Turn', 'Flip', 'Turn', 'Turn', 'Turn']) {
            if (label) {
                const before = await piece(id).locator('.sh-shape').elementHandle();
                await button(label).click();
                await page.waitForFunction(shape => !shape.isConnected, before);
            }
            if (await lies(id, at)) return;
        }
        assert.fail(`${name}: piece ${id + 1} cannot be turned as the solution has it`);
    };
    const put = async (id, at) => {
        await pick(id, at);
        await cell(at.held).click();
        await page.waitForFunction(([cells, id]) => cells.every(([row, column]) => document.querySelector(`.sh-cell[data-row="${row}"][data-col="${column}"]`)?.dataset.piece === String(id)), [at.cells, id])
            .catch(async () => assert.fail(`${name}: piece ${id + 1} is not where it should be: ${await status.textContent()}`));
    };
    const beside = (dot, ring) => dot && Math.abs(dot[0] - ring[0]) + Math.abs(dot[1] - ring[1]) === 1;
    const place = ([row, column]) => t('Row {0}, column {1}', row + 1, column + 1);
    const says = async (ring, label) => page.waitForFunction(([row, column, label]) => document.querySelector(`.sh-cell[data-row="${row}"][data-col="${column}"]`).getAttribute('aria-label') === label, [...ring, t(label, place(ring))])
        .catch(async () => assert.fail(`${name}: the ring says ${await cell(ring).getAttribute('aria-label')}`));
    const ring = today.rings[0], [one, two] = dotted.filter(id => beside(today.pieces[id].dot, ring));
    await says(ring, '{0}: ring');

    // No piece goes on a ring.
    await pick(one, today.pieces[one]);
    await cell(ring).click();
    await status.getByText(t('No piece goes on a ring. Put two dots next to it.')).waitFor();
    assert.equal(await screen.locator('.sh-filled').count(), 0, name + ': a piece went on a ring');
    if (!options.isMobile) {
        await cell(today.pieces[one].held).hover();
        await page.waitForFunction(([row, column]) => document.querySelector(`.sh-cell[data-row="${row}"][data-col="${column}"]`).classList.contains('sh-near'), ring);
    }
    await piece(one).click();

    // Dragged so that its dot comes next to the ring, the ring lights up; dropped there, it keeps the piece's colour.
    const from = await piece(one).locator('i').first().boundingBox(), first = (await piece(one).getAttribute('data-cells')).split(';')[0].split(',').map(Number);
    const top = Math.min(...today.pieces[one].cells.map(([row]) => row)), left = Math.min(...today.pieces[one].cells.map(([, column]) => column));
    const to = await cell([top + first[0], left + first[1]]).boundingBox();
    await page.mouse.move(from.x + from.width / 2, from.y + from.height / 2);
    await page.mouse.down();
    await page.mouse.move(to.x + to.width / 2 + 9, to.y + to.height / 2 + 9, {steps: 6});
    await page.mouse.move(to.x + to.width / 2, to.y + to.height / 2, {steps: 3});
    assert.equal(await page.locator('.sh-ghost i.sh-dot').count(), 1, name + ': the piece in the hand shows its dot');
    assert.deepEqual(await page.evaluate(() => [...document.querySelectorAll('.sh-drop-near')].map(near => near.dataset.row + ',' + near.dataset.col)), [String(ring)], name + ': the ring next to the dot lights up');
    await page.mouse.up();
    await says(ring, '{0}: ring, one dot next to it');
    assert.equal(await page.locator('.sh-drop-near').count(), 0);
    const colours = await page.evaluate(([[row, column], id]) => {
        const cell = document.querySelector(`.sh-cell[data-row="${row}"][data-col="${column}"]`), probe = document.querySelector('.sh-board').appendChild(document.createElement('i'));
        probe.style.color = `var(--fh-piece-${id})`;
        const wanted = getComputedStyle(probe).color;
        probe.remove();
        for (const motion of cell.getAnimations({subtree: true})) motion.finish();
        return [getComputedStyle(cell, '::before').borderTopColor, wanted];
    }, [ring, one]);
    assert.equal(colours[0], colours[1], name + ': the ring takes the colour of the piece');

    // The second dot fills it; taken back, the block is gone again.
    await put(two, today.pieces[two]);
    await says(ring, '{0}: ring, filled');
    assert.equal(await screen.locator('.sh-grown').count(), 1);
    assert.ok((await cell(today.pieces[two].dot).getAttribute('aria-label')).includes(t('{0}: piece {1}, dot', '', two + 1).slice(2)), name + ': the dot is named');
    await page.waitForTimeout(500);
    await shot('shapes-2-filled');
    if (!options.isMobile) { // Under the mouse the whole piece brightens, never one square of it.
        await cell(today.pieces[two].held).hover();
        const lit = id => page.waitForFunction(id => [...document.querySelectorAll('.sh-filled')].every(one => getComputedStyle(one).filter === (one.dataset.piece === id ? 'brightness(1.2)' : 'none')), id)
            .catch(async () => assert.fail(`${name}: lit squares are ${await page.evaluate(() => [...document.querySelectorAll('.sh-filled')].map(one => one.dataset.piece + ' ' + getComputedStyle(one).filter).join(', '))}`));
        await lit(String(two));
        await screen.locator('h1').hover();
        await lit('none');
    }
    await cell(today.pieces[two].held).click();
    await button('Take back').click();
    await says(ring, '{0}: ring, one dot next to it');
    assert.equal(await screen.locator('.sh-grown').count(), 0);
    await fits('a filled ring');

    // Every piece down and a ring still empty: the screen says why the board is not solved yet.
    const clear = async () => { await button('Clear all').click(); await page.waitForFunction(() => !document.querySelector('.sh-cell.sh-filled') && document.querySelectorAll('.sh-piece').length === 11); };
    await clear();
    for (const [id, at] of today.loose.entries()) await put(id, at);
    const wait = screen.locator('.sh-wait');
    await wait.waitFor();
    assert.equal(await wait.textContent(), t('Every piece is down, but a ring is still empty. Each ring needs two dots next to it.'));
    assert.equal(await screen.locator('.sh-done').count(), 0, name + ': solved with an empty ring');
    const box = await wait.boundingBox(), window = await page.evaluate(() => [document.documentElement.clientWidth, innerHeight]);
    assert.ok(box.x >= 0 && box.x + box.width <= window[0] + .5 && box.y + box.height <= window[1], name + ': the message leaves the screen');
    await fits('a full board');
    await shot('shapes-3-not-yet');
    await clear();

    // There is one solution, and a hint for a dotted piece shows its place in it, dot included.
    assert.equal(await screen.locator('.sh-solutions').textContent(), t('1 solution'));
    await piece(two).click();
    await button('Hint').click();
    await page.waitForFunction(count => document.querySelectorAll('.sh-hint').length === count, today.pieces[two].cells.length);
    assert.deepEqual(await page.evaluate(() => [...document.querySelectorAll('.sh-hint')].map(one => one.dataset.row + ',' + one.dataset.col).sort()), today.pieces[two].cells.map(String).sort(), name + ': the hint is the solution');
    assert.deepEqual(await page.evaluate(() => { const dot = document.querySelector('.sh-hint.sh-dot').dataset; return [Number(dot.row), Number(dot.col)]; }), today.pieces[two].dot, name + ": the hint shows the piece's dot");
    await fits('a hint');
    await page.waitForTimeout(400);
    await shot('shapes-4-hint');
    await piece(two).click();

    // The one solution, and how the rings filled on the way.
    for (const [id, at] of today.pieces.entries()) {
        await pick(id, at);
        await cell(at.held).click();
        if (id < 10) await page.waitForFunction(id => !document.querySelector(`.sh-piece[data-piece="${id}"]`), id);
    }
    await page.waitForFunction(() => document.activeElement?.id === 'sh-done-title');
    assert.equal(await screen.locator('.sh-grown').count(), today.rings.length, name + ': every ring is filled');
    await page.waitForTimeout(1300);
    await fits('the solved board');
    await shot('shapes-4-solved');
    const step = count => screen.locator('.sh-step b').getByText(t('{0} of {1}', count, 11), {exact: true}).waitFor();
    await button('First shape').click();
    await step(1);
    for (let count = 1; count <= 11; count++) {
        if (count > 1) { await page.keyboard.press('ArrowRight'); await step(count); }
        const filled = today.rings.filter(ring => today.pieces.slice(0, count).filter(at => beside(at.dot, ring)).length > 1).length;
        assert.equal(await screen.locator('.sh-grown').count(), filled, `${name}: ${filled} rings are filled after ${count} pieces`);
    }
    const saved = (await (await page.request.get(origin + '/fixture/fitness/list/shapes')).json()).find(entry => entry.author === undefined || entry.data.steps?.length === 11);
    assert.equal(saved?.data.steps.length, 11, name + ': the solve reached the server');

    // The rules name the rings, and a new hard board has some too; what they are for is not said again.
    await page.locator('#sh-help-open').click();
    const help = page.getByRole('dialog', {name: t('How to play')});
    await help.getByText(t('Hard and impossible boards have one solution, and rings that no piece covers. Put the dots of two pieces next to a ring and a block fills it.')).waitFor();
    await page.waitForTimeout(300);
    await shot('shapes-5-help');
    await page.keyboard.press('Escape');
    await help.waitFor({state: 'hidden'});
    await page.locator('#sh-new-open').click();
    const choose = page.getByRole('dialog', {name: t('New puzzle')});
    // Hard is the middle step now: nine pieces and a ring. Impossible is as large as the boards above, with one ring or two and numbers.
    for (const [level, pieces, rings] of [['Hard', 9, 1], ['Impossible', 11, 1]]) {
        if (level === 'Impossible') await page.locator('#sh-new-open').click();
        await choose.getByRole('group', {name: t('Free play')}).getByRole('button', {name: new RegExp('^' + t(level))}).click();
        await choose.waitFor({state: 'hidden'});
        await page.waitForFunction(pieces => document.querySelectorAll('.sh-piece').length === pieces, pieces);
        await screen.locator('.sd-chip.sd-level-' + level.toLowerCase()).getByText(t(level), {exact: true}).waitFor();
        assert.ok(await screen.locator('.sh-ring').count() >= rings, `${name}: a new ${level} board has rings`);
        await page.waitForTimeout(900); // the tray settles on its size
        await fits(level + ' board');
        await shot('shapes-6-' + level.toLowerCase());
    }
    assert.equal(await note.textContent(), t('A number says how many different pieces touch it.'), name + ': with rings known, the note explains the numbers');
}

async function topple(page, name, {options, shot, open, fits}) {
    const today = await (await page.request.get(origin + '/fixture/topple/today')).json();
    assert.ok(today.level === 'Hard' && today.best >= 40 && today.floor.join('').split('O').length === 3, `${name}: a long board with two lifts (${today.best})`);
    await open('topple');
    const screen = page.locator('.topple'), board = screen.locator('.tp-board'), status = screen.locator('.sd-status');
    const at = place => page.waitForFunction(place => document.querySelector('.tp-board')?.dataset.at === place, place.join(','), {timeout: 15000})
        .catch(async () => assert.fail(`${name}: the block is at ${await board.getAttribute('data-at')}, not ${place}`));
    await at(today.start);
    await page.waitForTimeout(700);
    await fits('the floor');
    await shot('topple-1-start');
    assert.equal((await screen.locator('#tp-floor li').allTextContents()).join(' ').split(t('lift tile')).length, 3, name + ': the lifts are named');

    // The first ride: where the tip alone would leave the block, and where it comes out.
    const landed = ([row, column, lie], move) => [row + (move === 0 ? lie === 0 ? -2 : -1 : move === 2 ? lie === 2 ? 2 : 1 : 0), column + (move === 3 ? lie === 0 ? -2 : -1 : move === 1 ? lie === 1 ? 2 : 1 : 0)];
    const ride = today.path.findIndex((move, step) => String(landed(step ? today.places[step - 1] : today.start, move)) !== String(today.places[step].slice(0, 2)));
    assert.ok(ride >= 0, name + ': the way takes a lift');
    for (let step = 0; step < ride; step++) {
        await page.keyboard.press(KEYS[today.path[step]]);
        if (step % 5 === 4) await at(today.places[step]);
    }
    if (ride) await at(today.places[ride - 1]);
    await page.waitForTimeout(400);
    await page.keyboard.press(KEYS[today.path[ride]]);
    await at(today.places[ride]);
    await status.getByText(t('The lift took the block to row {0}, column {1}.', today.places[ride][0] + 1, today.places[ride][1] + 1)).waitFor();
    await page.waitForTimeout(900);
    await shot('topple-2-lift');

    // The rest of the shortest way, then the same board played back.
    for (let step = ride + 1; step < today.path.length; step++) {
        await page.keyboard.press(KEYS[today.path[step]]);
        if (step % 6 === 0) await at(today.places[step]);
    }
    await page.waitForFunction(() => document.activeElement?.id === 'tp-done-title');
    assert.equal(await screen.locator('#tp-done-title').textContent(), t('{0} moves', today.best));
    await screen.locator('.tp-result').getByText(t('The fewest possible'), {exact: true}).waitFor();
    await fits('the solved floor');
    const june = screen.locator('.tp-solve').filter({hasText: 'June'});
    await june.click();
    await page.waitForFunction(end => document.querySelector('.tp-board').dataset.at !== end, today.places.at(-1).join(','));
    await page.waitForFunction(end => document.querySelector('.tp-board').dataset.at === end, today.places.at(-1).join(','), {timeout: 45000});

    await page.locator('#tp-help-open').click();
    const help = page.getByRole('dialog', {name: t('How to play')});
    await help.getByText(t('Lift: a block standing upright on it comes out of the other lift')).waitFor();
    await page.waitForTimeout(300);
    await shot('topple-3-help');
    assert.ok(await help.evaluate(dialog => dialog.scrollWidth <= dialog.clientWidth + 1), name + ': the rules scroll sideways');
    await page.keyboard.press('Escape');
}

async function check(name, engine, options, reducedMotion) {
    const browser = await engine.launch();
    try {
        const page = await fixturePage(browser, {...options, colorScheme: name.includes('mac') || name.includes('android') ? 'light' : 'dark', reducedMotion});
        page.setDefaultTimeout(9000);
        const errors = [];
        page.on('pageerror', error => errors.push(error.message));
        const post = url => page.request.post(origin + url);
        await post('/fixture/startup/default');
        await post('/fixture/fitness/reset');
        for (const game of ['shapes-', 'topple-']) await post('/fixture/preferences/forget/' + game);
        await post('/fixture/word-families/time?utc=' + encodeURIComponent('2026-12-27T10:00:00Z'));
        for (const game of ['shapes', 'topple']) await post(`/fixture/${game}/solve/june/0`);
        const with_ = {
            options,
            shot: async label => { if (capture) await page.screenshot({path: path.join(capture, `${name}${texts['Shapes'] ? '-hu' : ''}-${label}.png`)}); },
            open: async game => {
                await page.goto(origin);
                await page.getByRole('button', {name: new RegExp('^' + t('Games'))}).first().click();
                await page.locator('#game-' + game).click();
            },
            fits: async label => {
                const over = await page.evaluate(() => {
                    const main = document.querySelector('.workspace > main');
                    return [document.documentElement.scrollWidth - document.documentElement.clientWidth, main.scrollHeight - main.clientHeight, document.scrollingElement.scrollHeight - innerHeight,
                        ...[...document.querySelectorAll('.sudoku .sd-shell button, .sudoku .sd-shell p')].filter(one => { const box = one.getBoundingClientRect(); return box.width && !one.closest('.sh-solvers, .sd-status') && (box.bottom > innerHeight + 1 || box.right > document.documentElement.clientWidth + 1); }).map(one => one.className || one.textContent)];
                });
                assert.deepEqual(over.map(one => typeof one === 'number' ? Math.max(0, one - 1) : one), [0, 0, 0], `${name}: ${label} does not fit`);
            }
        };
        await shapes(page, name, with_);
        await topple(page, name, with_);
        assert.deepEqual(errors, [], name + ': page errors');
        console.log(name + ': hard boards passed');
    } finally { await browser.close(); }
}

runWithFixture(async () => {
    const only = process.argv[2] ?? '';
    for (const profile of profiles) if (profile[0].startsWith(only)) await check(...profile);
}).catch(error => { console.error(error); process.exitCode = 1; });
