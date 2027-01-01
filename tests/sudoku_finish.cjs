// The finished Sudoku (28 Dec 2026): the first time at a level, a slower one, a new best with its golden ending, and the way it looks
// when the board is opened again. PROFILE=<start of a name> runs one alone, SHOTS=<folder> saves pictures, FAMILYHUB_LANGUAGE=hu in Hungarian.
const assert = require('node:assert/strict');
const path = require('node:path');
const root = path.resolve(__dirname, '..');
const {chromium, webkit, devices} = require(require.resolve('playwright', {paths: [root, path.resolve(root, '../agent-dock')]}));
const {origin, runWithFixture, fixturePage} = require('./music_popup_unification.cjs');
const hu = process.env.FAMILYHUB_LANGUAGE === 'hu', strings = hu ? require('../clients/FamilyHub.App/wwwroot/strings.hu.json') : {};
const t = text => strings[text] ?? text;
const profiles = [
    ['windows', chromium, {viewport: {width: 1280, height: 720}, colorScheme: 'dark'}], ['wide', chromium, {viewport: {width: 2000, height: 1100}, colorScheme: 'light'}],
    ['mac', webkit, {viewport: {width: 1280, height: 800}, colorScheme: 'light'}], ['android', chromium, {...devices['Pixel 7'], colorScheme: 'dark'}],
    ['small', chromium, {...devices['Pixel 7'], viewport: {width: 360, height: 740}, colorScheme: 'light'}], ['iphone', webkit, {...devices['iPhone 13'], colorScheme: 'light'}],
    ['tall', webkit, {...devices['iPhone 13'], viewport: {width: 393, height: 800}, colorScheme: 'dark'}],
    ['side', chromium, {...devices['Pixel 7'], viewport: {width: 750, height: 342}, colorScheme: 'dark'}], ['calm', chromium, {...devices['Pixel 7'], colorScheme: 'dark', reducedMotion: 'reduce'}]
];

function solve(grid) {
    const cells = [...grid].map(Number);
    const free = (i, d) => !cells.some((value, k) => value === d && (Math.floor(k / 9) === Math.floor(i / 9) || k % 9 === i % 9 ||
        Math.floor(k / 27) === Math.floor(i / 27) && Math.floor(k % 9 / 3) === Math.floor(i % 9 / 3)));
    const fill = () => {
        const i = cells.indexOf(0);
        if (i < 0) return true;
        for (let d = 1; d <= 9; d++) if (free(i, d)) { cells[i] = d; if (fill()) return true; cells[i] = 0; }
        return false;
    };
    assert.ok(fill());
    return cells;
}

// Numbers that fit the board without a repeat and are still not the solution: a whole row, column or box, and all nine of one number.
function guesses(givens, solution) {
    const at = [...Array(81).keys()], units = at.slice(0, 9).flatMap(n => [at.filter(i => Math.floor(i / 9) === n), at.filter(i => i % 9 === n), at.filter(i => Math.floor(i / 27) * 3 + Math.floor(i % 9 / 3) === n)]);
    const peers = (a, b) => a !== b && units.some(unit => unit.includes(a) && unit.includes(b));
    const fill = (steps, board = [...givens], put = []) => {
        if (!steps.length) return put.some(([cell, digit]) => +digit !== solution[cell]) ? put : null;
        for (const [cell, digit] of steps[0](board)) {
            if (board[cell] !== '0' || at.some(other => board[other] === digit && peers(cell, other))) continue;
            const next = [...board]; next[cell] = digit;
            const found = fill(steps.slice(1), next, [...put, [cell, digit]]);
            if (found) return found;
        }
        return null;
    };
    const first = (list, make) => { for (const item of list) { const found = make(item); if (found) return found; } };
    return {line: first(units, unit => fill(unit.filter(cell => givens[cell] === '0').map(cell => () => [...'123456789'].map(digit => [cell, digit])))),
        nine: first([...'123456789'], digit => fill(at.slice(0, 9).filter(row => !givens.slice(row * 9, row * 9 + 9).includes(digit)).map(row => () => at.slice(row * 9, row * 9 + 9).map(cell => [cell, digit]))))};
}

async function check(name, engine, options) {
    const browser = await engine.launch();
    try {
        const page = await fixturePage(browser, options), errors = [];
        page.on('pageerror', error => errors.push(error.message));
        const shot = label => process.env.SHOTS ? page.screenshot({path: path.join(process.env.SHOTS, `${name}-${label}${hu ? '-hu' : ''}.png`)}) : null;
        await page.request.post(origin + '/fixture/startup/default');
        await page.goto(origin);
        const openGame = async () => {
            await page.locator('.hub-games, [data-app="Games"]').or(page.getByRole('button', {name: new RegExp('^' + t('Games') + '\\b')})).first().click();
            await page.getByRole('button', {name: /^Sudoku/}).click();
            await page.waitForFunction(() => document.querySelectorAll('.sd-cell').length === 81 && document.querySelector('.sudoku').dataset.theme);
        };
        await openGame();
        const box = selector => page.locator(selector).evaluate(node => { const {x, y, width, height} = node.getBoundingClientRect(); return {x, y, width, height}; });
        const digits = () => page.locator('.sd-cell').evaluateAll(cells => cells.map(cell => cell.querySelector('.sd-digit')?.textContent ?? '0').join(''));
        const seconds = text => text.split(':').reduce((sum, part) => sum * 60 + Number(part), 0);
        // Solves an easy puzzle; the last number waits, so the time is known to be longer or shorter than another.
        const play = async (wait, today, label) => {
            const old = await digits();
            await page.locator('#sd-new-open').click();
            await page.locator(today ? 'dialog[open] .pc-row' : 'dialog[open] .pc-free button').filter({hasText: t('Easy')}).first().click();
            await page.waitForFunction(before => [...document.querySelectorAll('.sd-cell')].map(cell => cell.querySelector('.sd-digit')?.textContent ?? '0').join('') !== before && !document.querySelector('dialog[open]'), old);
            const givens = await digits(), solution = solve(givens), empty = [...givens].flatMap((digit, index) => digit === '0' ? [index] : []);
            const last = empty.splice(Math.floor(empty.length / 2), 1)[0];
            await page.evaluate(async ([cells, solved]) => {
                for (const cell of cells) {
                    document.querySelector(`.sd-cell[data-cell="${cell}"]`).click();
                    document.querySelectorAll('.sd-key')[solved[cell] - 1].click();
                    await new Promise(done => setTimeout(done, 12));
                }
            }, [empty, solution]);
            await page.waitForFunction(() => document.querySelectorAll('.sd-digit').length === 80);
            await page.waitForTimeout(wait);
            await page.locator(`.sd-cell[data-cell="${last}"]`).click();
            const before = await box('.sd-grid'), pad = await box('.sd-digits');
            assert.ok((before.y + before.height <= pad.y || before.x + before.width <= pad.x) && pad.y + pad.height <= await page.evaluate(() => innerHeight) + .5, `${name}: the board and the numbers do not fit`);
            if (label) await shot(label);
            if (process.env.SIZES) console.log(name, await page.evaluate(() => innerHeight + ' ' + document.querySelector('main').clientHeight + ' ' + ['.sd-context', '.sd-play', '.sd-status', '.sd-pad', '.sd-tools', '.sd-digits'].map(part => part + ' ' + document.querySelector(part).getBoundingClientRect().height).join(', ') + JSON.stringify([...document.querySelectorAll('.sd-tool')].map(tool => [tool.offsetHeight, tool.innerText, tool.scrollWidth, getComputedStyle(tool).minHeight, getComputedStyle(tool).padding]))));
            await page.locator('.sd-key').nth(solution[last] - 1).click({timeout: 6000}).catch(async error => { await shot('stuck'); throw error; });
            await page.locator('.sd-result').waitFor();
            return before;
        };
        const read = async (label, before) => {
            await page.waitForTimeout(3300);
            await shot(label);
            const grid = await box('.sd-grid'), time = await box('.sd-result-time'), title = await box('.sd-result-title'), button = await box('.sd-finish .sd-primary');
            const state = await page.evaluate(() => ({title: document.querySelector('.sd-result-title').textContent, time: document.querySelector('.sd-result-time').textContent,
                compare: [...document.querySelectorAll('.sd-compare > div')].map(node => [...node.children].map(part => part.textContent)), best: document.querySelector('.sudoku').dataset.best,
                focus: document.activeElement.className, wide: document.documentElement.scrollWidth - document.documentElement.clientWidth, high: innerHeight,
                said: document.querySelector('.sd-status').textContent, cell: getComputedStyle(document.querySelector('.sd-cell')).backgroundColor,
                cut: [...document.querySelectorAll('.sd-result p, .sd-compare :is(dt, dd)')].filter(node => { const {left, right} = node.getBoundingClientRect(); return left < 4 || right > innerWidth - 4; }).length,
                running: document.querySelector('.sudoku').getAnimations({subtree: true}).filter(item => item.playState === 'running').length}));
            if (before) for (const side of ['x', 'y', 'width', 'height']) assert.ok(Math.abs(grid[side] - before[side]) <= 1, `${name} ${label}: the board moved, ${side} ${before[side]} to ${grid[side]}`);
            const apart = (one, two) => one.y + one.height <= two.y + .5 || two.y + two.height <= one.y + .5;
            const clear = (one, two) => apart(one, two) || one.x + one.width <= two.x + .5;
            assert.ok(clear(grid, time) && clear(grid, title) && clear(grid, button), `${name} ${label}: the result touches the board`);
            assert.ok(apart(await box('.sd-context'), title), `${name} ${label}: the result touches the level`);
            assert.ok(button.y + button.height <= state.high + .5, `${name} ${label}: the button is below the window`);
            assert.ok(button.height >= 44);
            // The button stands under the board, never at the bottom of a large window (owner, 1 Jan 2027).
            if (button.y > grid.y + grid.height) assert.ok(button.y - grid.y - grid.height <= 150, `${name} ${label}: the button is ${button.y - grid.y - grid.height} px below the board`);
            assert.equal(state.wide, 0, `${name} ${label}: scrolls sideways`);
            assert.equal(state.cut, 0, `${name} ${label}: words are cut`);
            assert.equal(state.running, 0, `${name} ${label}: something still moves`);
            assert.match(state.focus, /sd-cell|sudoku-title/, `${name} ${label}: focus went to ${state.focus || 'the page'}`);
            return state;
        };

        // A possible number sounds like the right one, so silence never tells that a guess is wrong (owner, 1 Jan 2027).
        const start = await digits(), guess = guesses(start, solve(start));
        assert.ok(guess.line && guess.nine, `${name}: no wrong guess fits this board`);
        for (const [kind, sound] of [['line', /^line[123]$/], ['nine', /^(nine|line[123])$/]]) {
            await page.evaluate(() => { window.heard = []; const real = window.realSounds ??= window.gameSounds; window.gameSounds = {...real, play: (...all) => { window.heard.push(all[0]); return real.play(...all); }}; });
            for (const [cell, digit] of guess[kind]) {
                await page.evaluate(() => { window.heard.length = 0; });
                await page.locator(`.sd-cell[data-cell="${cell}"]`).click();
                await page.locator('.sd-key').nth(digit - 1).click();
                await page.waitForFunction(() => window.heard.includes('write'));
            }
            await page.waitForTimeout(150);
            const heard = await page.evaluate(() => window.heard);
            assert.ok(heard.some(item => sound.test(item)) && !heard.includes('wrong'), `${name}: a possible ${kind} stayed silent, heard ${heard}`);
            for (const _ of guess[kind]) await page.getByRole('button', {name: t('Undo'), exact: true}).click();
            await page.waitForFunction(before => [...document.querySelectorAll('.sd-cell')].map(cell => cell.querySelector('.sd-digit')?.textContent ?? '0').join('') === before, start);
        }

        const first = await read('first', await play(5200, false, 'playing'));
        assert.deepEqual([first.title, first.compare, first.best], [t('Your first time at this level'), [], 'true'], `${name}: the first win at a level is golden`);
        const slow = await read('slower', await play(8200));
        assert.deepEqual([slow.title, slow.best], [t('Solved'), undefined]);
        assert.deepEqual(slow.compare[0], [t('Best time'), first.time]);
        assert.equal(slow.compare[1][0], t('Slower by'));
        assert.equal(seconds(slow.compare[1][1]), seconds(slow.time) - seconds(first.time));
        assert.ok(slow.said.includes(first.time), slow.said);

        const before = await play(0, true);
        // The time runs down from the old best, and the paper lies over the page without catching a press.
        if (name === 'calm') assert.equal(await page.locator('.sd-confetti').evaluate(node => node.width), 300, 'paper flies without motion');
        else {
            await page.waitForFunction(() => { const paper = document.querySelector('.sd-confetti'); return paper.width && [...paper.getContext('2d').getImageData(0, 0, paper.width, paper.height).data].some(Boolean); }, null, {timeout: 4000});
            await shot('best-1');
            await page.waitForTimeout(350);
            await shot('best-2');
            assert.equal(await page.locator('.sd-confetti').evaluate(node => getComputedStyle(node).pointerEvents), 'none');
        }
        const best = await read('best', before);
        assert.deepEqual([best.title, best.best, best.compare[0]], [t('New best time'), 'true', [t('Best before'), first.time]]);
        assert.equal(seconds(best.compare[1][1]), seconds(first.time) - seconds(best.time));
        assert.notEqual(best.cell, slow.cell, `${name}: the board did not turn gold`);

        // The gold stays when the board is opened again.
        await page.goto(origin);
        await openGame();
        const again = await page.evaluate(() => [document.querySelector('.sudoku').dataset.best, document.querySelector('.sd-result-time').textContent, document.querySelectorAll('.sd-celebrate').length]);
        assert.deepEqual(again, ['true', best.time, 0], `${name}: the board came back without its gold`);
        assert.deepEqual(errors, []);
        console.log('ok', name, hu ? 'hu' : '', first.time, slow.time, best.time);
    } finally { await browser.close(); }
}

runWithFixture(async () => {
    const only = process.env.PROFILE ?? '';
    for (const [name, engine, options] of profiles) if (name.startsWith(only)) await check(name, engine, options);
}).catch(error => { console.error(error); process.exitCode = 1; });
