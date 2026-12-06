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
        for (const digit of ['1', '5', '9']) await pad(digit).click();
        await until(empty[1], 'aria-label', /notes 1 5 9$/);
        await shot('4-sudoku-playing');
        await notes.click();
        for (let i = 0; i < 4; i++) await page.getByRole('button', {name: 'Undo', exact: true}).click();
        await until(first, 'aria-label', /empty$/);
        await until(empty[1], 'aria-label', /empty$/);

        // Keyboard: digits write into the focused cell, arrows move focus with the selection.
        await cell(first).focus();
        await page.keyboard.press(solution[first]);
        await until(first, 'aria-label', new RegExp(': ' + solution[first] + '$'));
        await page.keyboard.press('ArrowRight');
        const next = String(first % 9 === 8 ? first - 8 : first + 1);
        await page.waitForFunction(expected => document.activeElement?.dataset.cell === expected, next, {timeout: 5000});

        for (const index of empty.slice(1)) { await cell(index).click(); await pad(solution[index]).click(); }
        await page.locator('.sd-done').getByText(/^Solved in \d+:\d\d$/).waitFor();
        await page.waitForTimeout(1600);
        await noSideScroll('solved');
        await shot('5-sudoku-solved');
        const again = await page.getByRole('button', {name: 'Play a new puzzle'}).boundingBox();
        assert.ok(again.y + again.height <= height + 0.5, name + ': Play a new puzzle is below the window');

        await page.getByRole('button', {name: 'Play a new puzzle'}).click();
        const dialog = page.getByRole('dialog', {name: 'New puzzle'});
        await dialog.waitFor();
        await shot('6-new-puzzle');
        await dialog.getByRole('button', {name: /^Easy/}).click();
        await dialog.waitFor({state: 'hidden'});
        await page.waitForFunction(() => document.activeElement?.classList.contains('sd-cell'), null, {timeout: 5000});
        assert.equal(await page.locator('.sd-chip').allTextContents().then(chips => chips.join(',')), 'New puzzle,Easy');

        await page.getByRole('button', {name: 'Dark theme'}).click();
        await page.waitForFunction(() => document.querySelector('.sudoku')?.dataset.theme === 'dark');
        await page.mouse.move(2, 400);
        await page.waitForTimeout(400);
        await shot('7-sudoku-dark');
        assert.deepEqual(errors, []);
        console.log('ok', name, `board ${Math.round(gridBox.width)}px`);
    } finally {
        await browser.close();
    }
}

runWithFixture(async () => {
    if (capture) fs.mkdirSync(capture, {recursive: true});
    for (const [name, engine, options] of profiles) await check(name, engine, options);
}).catch(error => { console.error(error); process.exitCode = 1; });
