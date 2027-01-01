// Games screen and Sudoku on the four default browser profiles: layout, input, notes, conflicts, a full solve,
// the new-puzzle dialog and keyboard focus. Set SUDOKU_CAPTURE to a folder to keep screenshots.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const root = path.resolve(__dirname, '..');
const {chromium, webkit, devices} = require(require.resolve('playwright', {paths: [root, path.resolve(root, '../agent-dock')]}));
const {origin, runWithFixture, fixturePage} = require('./music_popup_unification.cjs');
const capture = process.env.SUDOKU_CAPTURE;

const profiles = [
    ['windows-chromium-1280', chromium, {viewport: {width: 1280, height: 800}}],
    ['mac-webkit-1280', webkit, {viewport: {width: 1280, height: 800}, deviceScaleFactor: 2}],
    ['android-chrome-pixel7', chromium, devices['Pixel 7']],
    ['iphone-safari-13', webkit, devices['iPhone 13']],
];

function solve(grid) {
    const cells = [...grid].map(Number);
    const ok = (i, d) => {
        const r = Math.floor(i / 9), c = i % 9, br = r - r % 3, bc = c - c % 3;
        for (let k = 0; k < 9; k++)
            if (cells[r * 9 + k] === d || cells[k * 9 + c] === d || cells[(br + Math.floor(k / 3)) * 9 + bc + k % 3] === d) return false;
        return true;
    };
    const fill = () => {
        const i = cells.indexOf(0);
        if (i < 0) return true;
        for (let d = 1; d <= 9; d++) if (ok(i, d)) { cells[i] = d; if (fill()) return true; cells[i] = 0; }
        return false;
    };
    assert.ok(fill(), 'the puzzle has a solution');
    return cells.join('');
}

async function check(name, engine, options) {
    const browser = await engine.launch();
    try {
        const page = await fixturePage(browser, {...options, colorScheme: 'light'});
        const errors = [];
        page.on('pageerror', error => errors.push(error.message));
        const shot = async label => { if (capture) await page.screenshot({path: path.join(capture, `${name}-${label}.png`)}); };
        const noSideScroll = async label => assert.ok(await page.evaluate(() =>
            document.documentElement.scrollWidth <= document.documentElement.clientWidth), `${name}: ${label} scrolls sideways`);
        await page.request.post(origin + '/fixture/startup/default');
        await page.goto(origin);
        await page.evaluate(() => localStorage.clear());
        const gamesTile = page.getByRole('button', {name: /^Games\b/});
        await gamesTile.waitFor();
        await page.waitForTimeout(1200);
        await shot('1-hub');
        await gamesTile.click();
        await page.locator('.games-apps').waitFor();
        await page.getByRole('heading', {name: 'Games', level: 1}).waitFor();
        await noSideScroll('Games');
        await shot('2-games');

        await page.getByRole('button', {name: /^Sudoku\b/}).click();
        const board = page.getByRole('grid', {name: 'Sudoku grid'});
        await board.waitFor();
        await page.waitForFunction(() => document.querySelector('.sudoku')?.dataset.theme);
        const cells = board.locator('.sd-cell');
        assert.equal(await cells.count(), 81);
        // The board and the number pad fit in the window without scrolling.
        const gridBox = await board.boundingBox();
        const padBox = await page.locator('.sd-digits').boundingBox();
        const height = await page.evaluate(() => innerHeight);
        assert.ok(gridBox.y + gridBox.height <= padBox.y, `${name}: board overlaps the pad`);
        assert.ok(padBox.y + padBox.height <= height + 0.5, `${name}: pad below the window (${padBox.y + padBox.height} > ${height})`);
        assert.ok(gridBox.width >= 250 && Math.abs(gridBox.width - gridBox.height) < 2, `${name}: board ${gridBox.width}x${gridBox.height}`);
        assert.ok(padBox.height >= 44, `${name}: number keys ${padBox.height}px tall`);
        await noSideScroll('Sudoku');
        await shot('3-sudoku-new');

        const labels = await cells.evaluateAll(nodes => nodes.map(node => node.getAttribute('aria-label')));
        const givens = labels.map(label => (label.match(/: (\d), given$/) || [0, '0'])[1]).join('');
        const solution = solve(givens);
        const empty = [...givens].flatMap((digit, index) => digit === '0' ? [index] : []);
        const pad = digit => page.locator('.sd-digits').getByRole('button', {name: new RegExp(`^${digit},`)});
        const cell = index => board.locator(`.sd-cell[data-cell="${index}"]`);

        // The screen stays open in the background: when the app returns on a new day, the daily grid follows the date.
        // The first profile opens today's puzzle; later ones reopen the random game the previous profile left, which stays.
        const shownGivens = () => cells.evaluateAll(nodes => nodes.map(node =>
            (node.getAttribute('aria-label').match(/: (\d), given$/) || [0, '0'])[1]).join(''));
        const clock = async utc => {
            assert.ok((await page.request.post(origin + '/fixture/word-families/time?utc=' + utc)).ok());
            await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
        };
        const dailyShown = /Today's puzzle/.test(await page.locator('.sd-chip').first().textContent());
        await clock(new Date(Date.now() + 86400000).toISOString());
        if (dailyShown) await page.waitForFunction(old => [...document.querySelectorAll('.sd-cell')].map(node =>
            (node.getAttribute('aria-label').match(/: (\d), given$/) || [0, '0'])[1]).join('') !== old, givens, {timeout: 5000});
        else await page.waitForTimeout(500);
        assert.equal((await shownGivens()) !== givens, dailyShown, name + ': only a daily grid moves to the new day');
        await clock(new Date().toISOString());
        if (dailyShown) await page.waitForFunction(old => [...document.querySelectorAll('.sd-cell')].map(node =>
            (node.getAttribute('aria-label').match(/: (\d), given$/) || [0, '0'])[1]).join('') === old, givens, {timeout: 5000});
        assert.equal(await shownGivens(), givens, name + ': back on the same day, the same grid returns');
        // Blazor renders after each event, so wait for the attribute rather than reading it once.
        const until = (index, attribute, pattern) => page.waitForFunction(([i, a, source]) =>
            new RegExp(source).test(document.querySelector(`.sd-cell[data-cell="${i}"]`)?.getAttribute(a) ?? ''),
            [index, attribute, pattern.source], {timeout: 5000});

        // A wrong digit that repeats in its row turns red; Undo removes it.
        const first = empty[0];
        const rowStart = Math.floor(first / 9) * 9;
        const rowDigit = givens.slice(rowStart, rowStart + 9).replace(/0/g, '')[0];
        await cell(first).click();
        await pad(rowDigit).click();
        await until(first, 'class', /sd-conflict/);
        await page.locator('.sd-status').getByText('This number repeats in its row, column or box.').waitFor();
        // Notes go into another empty cell.
        const notes = page.getByRole('button', {name: 'Notes', exact: true});
        await notes.click();
        await page.locator('.sd-tool[aria-pressed="true"]').waitFor({timeout: 5000});
        await cell(empty[1]).click();
        const notesGrid = await page.locator('.sd-grid').first().boundingBox();
        const size = await cell(empty[1]).boundingBox();
        // All nine notes fit without resizing the cell or the board (owner, 8 Dec 2026).
        for (const digit of '123456789') await pad(digit).click();
        await until(empty[1], 'aria-label', /notes 1 2 3 4 5 6 7 8 9$/);
        const after = await cell(empty[1]).boundingBox();
        assert.ok(Math.abs(after.width - size.width) < .5 && Math.abs(after.height - size.height) < .5, name + ': notes resized the cell');
        assert.deepEqual(await page.locator('.sd-grid').first().boundingBox(), notesGrid, name + ': notes resized the board');
        assert.ok(await cell(empty[1]).locator('.sd-notes i').evaluateAll(items => items.every(item => {
            const box = item.getBoundingClientRect(), outer = item.closest('.sd-cell').getBoundingClientRect();
            return item.textContent && box.top >= outer.top - .5 && box.bottom <= outer.bottom + .5;
        })), name + ': a note is missing or outside its cell');
        // The notes of a highlighted number light up in its colour (owner, 1 Jan 2027).
        const counts = [...givens].reduce((all, digit) => ({...all, [digit]: (all[digit] ?? 0) + 1}), {}), lit = [...givens].findIndex(digit => digit !== '0' && counts[digit] > 1);
        await cell(lit).click();
        await until(lit, 'class', /sd-selected/);
        await page.waitForTimeout(300);
        const glow = await page.evaluate(at => ({notes: [...document.querySelectorAll(`.sd-cell[data-cell="${at}"] .sd-notes .sd-same`)].map(item => item.textContent + getComputedStyle(item).backgroundColor),
            number: getComputedStyle(document.querySelector('.sd-cell.sd-same:not(.sd-conflict)')).backgroundColor}), empty[1]);
        assert.deepEqual(glow.notes, [givens[lit] + glow.number], name + ': the note of the highlighted number lights up');
        // It stays lit on an empty square while notes are on, and a typed note lights up its own number (owner, 1 Jan 2027).
        const lights = (digit, what) => page.waitForFunction(([digit, givens]) => {
            const all = [...document.querySelectorAll('.sd-cell.sd-same')].map(item => +item.dataset.cell), same = [...givens].flatMap((value, at) => value === digit ? [at] : []);
            return same.every(at => all.includes(at)) && all.every(at => document.querySelector(`.sd-cell[data-cell="${at}"] .sd-digit`).textContent === digit);
        }, [digit, givens], {timeout: 5000}).catch(() => assert.fail(name + ': ' + what));
        await cell(empty[1]).click();
        await until(empty[1], 'class', /sd-selected/);
        await lights(givens[lit], 'the number went dark on an empty square');
        const typed = [...'123456789'].find(digit => digit !== givens[lit] && counts[digit] > 1);
        await pad(typed).click();
        await lights(typed, 'the number of a typed note went dark');
        await pad(typed).click();
        await until(empty[1], 'aria-label', /notes 1 2 3 4 5 6 7 8 9$/);
        await lights(typed, 'the number of a removed note went dark');
        await shot('4-sudoku-playing');
        await checkClear(page, name, {labels, height});
        await notes.click();
        // Backspace on a number brings back the notes under it and around it; once more takes them away (owner, 1 Jan 2027).
        const marks = () => page.locator('.sd-cell').evaluateAll(cells => cells.map(item => item.querySelector('.sd-digit')?.textContent ?? [...item.querySelectorAll('.sd-notes i')].map(note => note.textContent || '.').join('')).join('|'));
        const noted = await marks();
        await cell(empty[1]).click();
        await pad(solution[empty[1]]).click();
        await until(empty[1], 'aria-label', new RegExp(': ' + solution[empty[1]] + '$'));
        await cell(empty[1]).focus();
        await page.keyboard.press('Backspace');
        await until(empty[1], 'aria-label', /notes 1 2 3 4 5 6 7 8 9$/);
        assert.equal(await marks(), noted, name + ': Backspace did not bring every note back');
        await page.keyboard.press('Backspace');
        await until(empty[1], 'aria-label', /empty$/);
        for (let i = 0; i < 3; i++) await page.getByRole('button', {name: 'Undo', exact: true}).click();
        await page.waitForFunction(at => document.querySelector(`.sd-cell[data-cell="${at}"] .sd-notes`)?.textContent === '123456789', empty[1]);
        for (let i = 0; i < 12; i++) await page.getByRole('button', {name: 'Undo', exact: true}).click();
        await until(first, 'aria-label', /empty$/);
        await until(empty[1], 'aria-label', /empty$/);
        await checkUnsure(page, name, {shot, empty, options, givens});
        await checkCheckpoint(page, name, {shot, empty, options});

        // Keyboard: digits write into the focused cell, arrows move focus with the selection.
        await cell(first).focus();
        await page.keyboard.press(solution[first]);
        await until(first, 'aria-label', new RegExp(': ' + solution[first] + '$'));
        await page.keyboard.press('ArrowRight');
        const next = String(first % 9 === 8 ? first - 8 : first + 1);
        await page.waitForFunction(expected => document.activeElement?.dataset.cell === expected, next, {timeout: 5000});

        for (const index of empty.slice(1)) { await cell(index).click(); await pad(solution[index]).click(); }
        await page.locator('.sd-done').getByRole('button', {name: 'Play a new puzzle'}).waitFor();
        await page.waitForTimeout(1600);
        await noSideScroll('solved');
        await shot('5-sudoku-solved');
        const again = await page.getByRole('button', {name: 'Play a new puzzle'}).boundingBox();
        assert.ok(again.y + again.height <= height + 0.5, name + ': Play a new puzzle is below the window');

        // The solved puzzle shows in the statistics together with how it was played.
        await page.getByRole('button', {name: 'Statistics'}).click();
        const stats = page.getByRole('dialog', {name: 'Statistics'});
        await stats.waitFor();
        await stats.getByText(/^Puzzles solved: [1-9]/).waitFor();
        await stats.getByText('How you play', {exact: true}).waitFor();
        assert.ok(await stats.locator('.sd-stat-table tbody tr').count() === 4, name + ': one row per level');
        await shot('5b-sudoku-statistics');
        await page.keyboard.press('Escape');
        await stats.waitFor({state: 'hidden'});
        assert.equal(await page.evaluate(() => document.activeElement?.id), 'sd-stats-open', name + ': focus returns to the statistics button');

        await page.getByRole('button', {name: 'Play a new puzzle'}).click();
        const dialog = page.getByRole('dialog', {name: 'New puzzle'});
        await dialog.waitFor();
        await shot('6-new-puzzle');
        await dialog.getByRole('group', {name: 'Free play'}).getByRole('button', {name: /^Easy/}).click();
        await dialog.waitFor({state: 'hidden'});
        await page.waitForFunction(() => document.activeElement?.classList.contains('sd-cell'), null, {timeout: 5000});
        assert.equal(await page.locator('.sd-chip').allTextContents().then(chips => chips.join(',')), 'Free play,Easy');

        await page.getByRole('button', {name: 'Dark theme'}).click();
        await page.waitForFunction(() => document.querySelector('.sudoku')?.dataset.theme === 'dark');
        await page.mouse.move(2, 400);
        await page.waitForTimeout(400);
        await shot('7-sudoku-dark');
        await checkContinue(page, name, {shot, noSideScroll, options});
        assert.deepEqual(errors, []);
        console.log('ok', name, `board ${Math.round(gridBox.width)}px`);
    } finally {
        await browser.close();
    }
}

// Clear board takes away every number and note the player wrote, and one Undo brings them back (owner, 23 Dec 2026).
async function checkClear(page, name, {labels, height}) {
    const tools = page.locator('.sd-tools'), clear = tools.getByRole('button', {name: 'Clear all', exact: true});
    const shown = () => page.locator('.sd-cell').evaluateAll(nodes => nodes.map(node => node.getAttribute('aria-label')));
    const until = expected => page.waitForFunction(wanted =>
        JSON.stringify([...document.querySelectorAll('.sd-cell')].map(node => node.getAttribute('aria-label'))) === wanted, JSON.stringify(expected), {timeout: 5000});
    const played = await shown(), board = await page.locator('.sd-grid').boundingBox();
    assert.notDeepEqual(played, labels, name + ': the check needs a board with moves on it');
    const boxes = await tools.getByRole('button').evaluateAll(nodes => nodes.map(node => {
        const box = node.getBoundingClientRect(), text = node.querySelector('span').getBoundingClientRect();
        return {left: box.left, right: box.right, top: box.top, bottom: box.bottom, inside: text.left >= box.left - .5 && text.right <= box.right + .5};
    }));
    assert.equal(boxes.length, 6, name + ': six tools');
    assert.ok(boxes.every(box => box.inside && box.bottom - box.top >= 44 && Math.abs(box.top - boxes[0].top) < 1 && box.bottom <= height),
        `${name}: the tools do not fit in one row ${JSON.stringify(boxes)}`);
    assert.ok(boxes.every((box, at) => at === 0 || box.left >= boxes[at - 1].right - .5), name + ': the tools overlap');
    await clear.click();
    await page.locator('.sd-status').getByText('Board cleared. Undo brings it back.').waitFor();
    await until(labels);
    await page.waitForFunction(button => button.getAttribute('aria-disabled') === 'true', await clear.elementHandle(), {timeout: 5000});
    await clear.click({force: true}); // nothing left to clear, and nothing for Undo to bring back
    assert.deepEqual(await page.locator('.sd-grid').boundingBox(), board, name + ': clearing resized the board');
    await tools.getByRole('button', {name: 'Undo', exact: true}).click();
    await until(played);
    assert.equal(await clear.getAttribute('aria-disabled'), null, name + ': the board can be cleared again');
}

// Numbers the player is not sure of have a colour of their own, and the same number again makes them sure (owner, 1 Jan 2027).
async function checkUnsure(page, name, {shot, empty, options, givens}) {
    const pen = page.locator('.sd-pen'), notes = page.locator('.sd-tools').getByRole('button', {name: 'Notes', exact: true}), press = button => options.hasTouch ? button.tap() : button.click();
    const label = (cell, pattern) => page.waitForFunction(([cell, pattern]) => new RegExp(pattern).test(document.querySelector(`.sd-cell[data-cell="${cell}"]`).getAttribute('aria-label')), [cell, pattern], {timeout: 5000})
        .catch(async () => assert.fail(`${name}: ${await page.locator(`.sd-cell[data-cell="${cell}"]`).getAttribute('aria-label')}, not ${pattern}`));
    const on = (button, value) => button.and(page.locator(`[aria-pressed="${value}"]`)).waitFor({timeout: 5000});
    const box = at => Math.floor(Math.floor(at / 9) / 3) * 3 + Math.floor(at % 9 / 3), sees = (a, b) => Math.floor(a / 9) === Math.floor(b / 9) || a % 9 === b % 9 || box(a) === box(b);
    const fits = cell => '123456789'.split('').find(digit => ![...givens].some((given, at) => given === digit && sees(at, cell)));
    const sure = empty[2], guess = empty.find(cell => cell > sure && !sees(cell, sure)), ink = cell => page.locator(`.sd-cell[data-cell="${cell}"]`).evaluate(node => getComputedStyle(node).color);
    const write = async cell => { await page.locator(`.sd-cell[data-cell="${cell}"]`).click(); await page.locator('.sd-digits').getByRole('button', {name: new RegExp(`^${fits(cell)},`)}).click(); };
    await write(sure);
    await label(sure, `: ${fits(sure)}$`);
    await press(notes); await on(notes, true);
    await press(pen); await on(pen, true); await on(notes, false);
    await write(guess);
    await label(guess, `: ${fits(guess)}, not sure$`);
    await page.locator(`.sd-cell[data-cell="${empty.at(-1)}"]`).click();
    await page.waitForTimeout(300);
    assert.notEqual(await ink(guess), await ink(sure), name + ': an unsure number has its own colour');
    await shot('4a-sudoku-unsure');
    await press(pen); await on(pen, false);
    await write(guess);
    await label(guess, `: ${fits(guess)}$`);
    for (const pattern of [`: ${fits(guess)}, not sure$`, ': empty$']) { await page.getByRole('button', {name: 'Undo', exact: true}).click(); await label(guess, pattern); }
    await page.locator(`.sd-cell[data-cell="${guess}"]`).focus();
    await page.keyboard.press('u'); await on(pen, true);
    await page.keyboard.press('u'); await on(pen, false);
    await page.getByRole('button', {name: 'Undo', exact: true}).click();
    await label(sure, ': empty$');
}

// A checkpoint keeps a position; Go back returns to it in one step, and one Undo brings the guess back (owner, 24 Dec 2026).
async function checkCheckpoint(page, name, {shot, empty, options}) {
    const tools = page.locator('.sd-tools'), tool = label => tools.getByRole('button', {name: label, exact: true}), status = page.locator('.sd-status');
    const press = async button => { await (options.hasTouch ? button.tap() : button.click()); };
    const read = () => page.locator('.sd-cell').evaluateAll(nodes => nodes.map(node => node.getAttribute('aria-label')));
    const until = (expected, what) => page.waitForFunction(wanted =>
        JSON.stringify([...document.querySelectorAll('.sd-cell')].map(node => node.getAttribute('aria-label'))) === wanted, JSON.stringify(expected), {timeout: 5000})
        .catch(async () => assert.fail(`${name}: ${what}: ${JSON.stringify((await read()).flatMap((label, at) => label !== expected[at] ? [label, 'not ' + expected[at]] : []))}`));
    const said = text => status.getByText(text, {exact: true}).waitFor({timeout: 5000});
    const off = async (button, value, what) => page.waitForFunction(([button, value]) => (button.getAttribute('aria-disabled') === 'true') === value, [await button.elementHandle(), value], {timeout: 5000})
        .catch(() => assert.fail(`${name}: ${what}`));
    const write = async (cell, digit) => {
        await page.locator(`.sd-cell[data-cell="${cell}"]`).click();
        await page.locator('.sd-digits').getByRole('button', {name: new RegExp(`^${digit},`)}).click();
        await page.waitForFunction(([cell, digit]) => document.querySelector(`.sd-cell[data-cell="${cell}"]`).getAttribute('aria-label').includes(': ' + digit), [cell, digit]);
    };
    const colour = cell => page.locator(`.sd-cell[data-cell="${cell}"]`).evaluate(node => getComputedStyle(node).color);
    const [sure, guess, further, last] = empty.slice(4, 8);
    await write(sure, 1);
    const board = await page.locator('.sd-grid').boundingBox();
    await press(tool('Checkpoint'));
    await said('Checkpoint set. Go back returns to this position.');
    assert.equal(await tool('Checkpoint').getAttribute('aria-pressed'), 'true', name + ': the checkpoint is on');
    const first = await read();
    await off(tool('Go back'), true, 'Go back waits for a move');

    // A guess in another colour, a second checkpoint inside it, and back one after the other.
    await write(guess, 2);
    assert.equal(await tool('Checkpoint').getAttribute('aria-pressed'), 'false', name + ': the position has moved on');
    assert.match(await page.locator(`.sd-cell[data-cell="${guess}"]`).getAttribute('aria-label'), /after the checkpoint|repeats/);
    await write(further, 3);
    await page.locator(`.sd-cell[data-cell="${sure}"]`).click();
    await shot('4b-sudoku-guess');
    await press(tool('Checkpoint'));
    await page.waitForFunction(() => [...document.querySelectorAll('.sd-tools button')].some(button => button.getAttribute('aria-pressed') === 'true' && button.textContent.trim() === 'Checkpoint'));
    const second = await read(); // from here on nothing is after the checkpoint
    await write(last, 4);
    const third = await read();
    await press(tool('Go back'));
    await said('Back at the checkpoint');
    await until(second, 'the second checkpoint');
    assert.equal(await page.locator('.sd-cell.sd-selected').getAttribute('data-cell'), String(last), name + ': the cell the guess began in is picked');
    await press(tool('Undo'));
    await until(third, 'one Undo brings the guess back');
    await page.locator(`.sd-cell[data-cell="${sure}"]`).focus();
    await page.keyboard.press('b');
    await until(second, 'B goes back too');
    await page.keyboard.press('b');
    await until(first, 'the first checkpoint');
    await off(tool('Go back'), true, 'nothing is left to go back to');
    assert.deepEqual(await page.locator('.sd-grid').boundingBox(), board, name + ': the checkpoint resized the board');

    // The checkpoint is kept with the game when the app opens again.
    await write(guess, 5);
    await page.goto(origin);
    await page.getByRole('button', {name: /^Games\b/}).click();
    await page.getByRole('button', {name: /^Sudoku\b/}).click();
    await tool('Go back').waitFor();
    await press(tool('Go back'));
    await until(first, 'the checkpoint after a restart');

    // Pressed again at the checkpoint, it is gone and the board can be cleared.
    await page.locator(`.sd-cell[data-cell="${sure}"]`).focus();
    await page.keyboard.press('c');
    await said('Checkpoint removed');
    await tool('Clear all').waitFor();
    assert.equal(await tool('Checkpoint').getAttribute('aria-pressed'), 'false');
    await press(tool('Clear all'));
    await said('Board cleared. Undo brings it back.');
    await page.locator(`.sd-cell[data-cell="${empty[0]}"]`).click(); // where the checks that follow begin
}

// New puzzles left unfinished wait behind Continue a puzzle in the New puzzle window (owner, 20 and 25 Dec 2026).
async function checkContinue(page, name, {shot, noSideScroll, options}) {
    await page.request.post(origin + '/fixture/preferences/forget/sudoku-');
    await page.goto(origin);
    await page.getByRole('button', {name: /^Games\b/}).click();
    await page.getByRole('button', {name: /^Sudoku\b/}).click();
    const board = page.getByRole('grid', {name: 'Sudoku grid'});
    await board.waitFor();
    const dialog = page.getByRole('dialog', {name: 'New puzzle'});
    const more = dialog.getByRole('button', {name: 'Continue a puzzle'}), list = page.getByRole('dialog', {name: 'Continue a puzzle'});
    const waiting = list.locator('.sd-choice');
    const labels = () => board.locator('.sd-cell').evaluateAll(nodes => nodes.map(node => node.getAttribute('aria-label')));
    const pad = digit => page.locator('.sd-digits').getByRole('button', {name: new RegExp(`^${digit},`)});
    const open = async () => { await page.locator('#sd-new-open').click(); await dialog.waitFor(); };
    const onGrid = () => page.waitForFunction(() => document.activeElement?.classList.contains('sd-cell'), null, {timeout: 5000});
    const start = async level => {
        await open();
        await dialog.getByRole('group', {name: 'Free play'}).getByRole('button', {name: new RegExp('^' + level + '(?! puzzle)')}).click();
        await dialog.waitFor({state: 'hidden'});
        await onGrid();
    };
    // Writes the first digits of the solution, then waits until the board shows them.
    const play = async count => {
        const shown = await labels();
        const solution = solve(shown.map(label => (label.match(/: (\d), given$/) || [0, '0'])[1]).join(''));
        const empty = shown.flatMap((label, index) => /: \d/.test(label) ? [] : [index]).slice(0, count);
        for (const index of empty) { await board.locator(`.sd-cell[data-cell="${index}"]`).click(); await pad(solution[index]).click(); }
        await page.waitForFunction(([index, digit]) => document.querySelector(`.sd-cell[data-cell="${index}"]`).getAttribute('aria-label').includes(': ' + digit),
            [empty.at(-1), solution[empty.at(-1)]]);
        return labels();
    };

    await start('Easy');
    await open();
    assert.equal(await more.count(), 0, name + ': nothing was started yet');
    await page.keyboard.press('Escape');
    const easy = await play(3);
    await page.waitForFunction(() => !/^0:0[01]$/.test(document.querySelector('.sd-time, .sd-clock, [class*="sd-time"]')?.textContent ?? ''), null, {timeout: 5000}).catch(() => {});
    await start('Medium');
    const medium = await play(2);
    await start('Hard');
    await open();
    await page.waitForFunction(() => document.querySelectorAll('dialog[open] .pc-board svg').length === 4);
    await shot('8-new-puzzle');
    assert.ok(!(await dialog.innerText()).includes('0:00 so far'), name + ': a board that was only opened counts as started');
    await more.click();
    await page.waitForFunction(() => document.activeElement?.id === 'sd-new-back');
    assert.deepEqual((await waiting.evaluateAll(nodes => nodes.map(node => node.getAttribute('aria-label').replace(/\d+:\d\d/, 'TIME')))),
        ['Medium puzzle, TIME played', 'Easy puzzle, TIME played'], name + ': the last played puzzle comes first');
    await noSideScroll('the Continue list');
    await page.waitForTimeout(500);
    await shot('8-continue');
    const box = await list.boundingBox(), last = await waiting.last().boundingBox();
    const size = await page.evaluate(() => [document.documentElement.clientWidth, innerHeight]);
    assert.ok(box.x >= -.5 && box.x + box.width <= size[0] + .5 && box.y + box.height <= size[1] + .5, name + ': the window leaves the screen');
    assert.ok(last.width >= 44 && last.height >= 44, name + ': a puzzle to continue is too small to tap');

    // Enter on the Easy one brings its numbers back, with the grid ready for the keyboard.
    await waiting.last().focus();
    await page.keyboard.press('Enter');
    await list.waitFor({state: 'hidden'});
    await onGrid();
    await page.locator('.sd-status').getByText('Puzzle continued, Easy').waitFor();
    assert.deepEqual(await labels(), easy, name + ': the puzzle came back different');

    // After the app was closed the puzzle on screen is back, and the other one still waits.
    await page.goto(origin);
    await page.getByRole('button', {name: /^Games\b/}).click();
    await page.getByRole('button', {name: /^Sudoku\b/}).click();
    await page.waitForFunction(count => document.querySelectorAll('.sd-cell').length === count, 81);
    assert.deepEqual(await labels(), easy, name + ': the open puzzle was lost with the app');
    await play(81);
    await page.locator('.sd-done').getByRole('button', {name: 'Play a new puzzle'}).waitFor();
    await open();
    await more.click();
    await list.waitFor();
    assert.equal(await waiting.count(), 1, name + ': a solved puzzle has nothing to continue');
    await waiting.first()[options.hasTouch ? 'tap' : 'click']();
    await list.waitFor({state: 'hidden'});
    await onGrid();
    assert.deepEqual(await labels(), medium, name + ': the other puzzle came back different');
    await start('Easy'); // the next profile opens an untouched board
}

runWithFixture(async () => {
    if (capture) fs.mkdirSync(capture, {recursive: true});
    const only = process.argv[2] ?? ''; // the start of a profile's name runs that one alone
    for (const [name, engine, options] of profiles) if (name.startsWith(only)) await check(name, engine, options);
}).catch(error => { console.error(error); process.exitCode = 1; });
