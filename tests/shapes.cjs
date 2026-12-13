// Shapes on the four default browser profiles: the Games tile, layout, picking and placing by tap, by drag and by keyboard,
// turning and flipping, taking a piece back, a full solve, statistics and a new board. Set SHAPES_CAPTURE to keep screenshots.
const assert = require('node:assert/strict');
const path = require('node:path');
const root = path.resolve(__dirname, '..');
const {chromium, webkit, devices} = require(require.resolve('playwright', {paths: [root, path.resolve(root, '../agent-dock')]}));
const {origin, runWithFixture, fixturePage} = require('./music_popup_unification.cjs');
const capture = process.env.SHAPES_CAPTURE;

const profiles = [
    ['windows-chromium', chromium, {viewport: {width: 1280, height: 800}}, 'no-preference'],
    ['mac-webkit', webkit, {viewport: {width: 1280, height: 800}, deviceScaleFactor: 2}, 'reduce'],
    ['android-chromium', chromium, devices['Pixel 7'], 'no-preference'],
    ['iphone-webkit', webkit, devices['iPhone 13'], 'reduce'],
];

async function check(name, engine, options, reducedMotion) {
    const browser = await engine.launch();
    try {
        const page = await fixturePage(browser, {...options, colorScheme: 'dark', reducedMotion});
        const errors = [];
        page.on('pageerror', error => errors.push(error.message));
        const shot = async label => { if (capture) await page.screenshot({path: path.join(capture, `${name}-${label}.png`)}); };
        const noSideScroll = async label => assert.ok(await page.evaluate(() =>
            document.documentElement.scrollWidth <= document.documentElement.clientWidth), `${name}: ${label} scrolls sideways`);
        await page.waitForTimeout(1000);
        await page.request.post(origin + '/fixture/startup/default');
        await page.request.post(origin + '/fixture/fitness/reset');
        await page.request.post(origin + '/fixture/preferences/forget/shapes-');
        const today = await (await page.request.get(origin + '/fixture/shapes/today')).json();
        await page.goto(origin);
        await page.evaluate(() => localStorage.clear());
        await page.getByRole('button', {name: /^Games\b/}).click();
        const tile = page.getByRole('button', {name: /^Shapes\b/});
        await tile.waitFor();
        await noSideScroll('Games');
        await tile.scrollIntoViewIfNeeded();
        await shot('1-games');
        await tile.click();

        const screen = page.locator('.shapes');
        await page.waitForFunction(() => document.activeElement?.id === 'shapes-title');
        await page.waitForFunction(count => document.querySelectorAll('.sh-cell').length === count, today.rows * today.columns);
        const pieces = today.pieces.length;
        assert.equal(await screen.locator('.sh-piece').count(), pieces, name + ': every piece starts in the tray');
        const cell = (row, column) => screen.locator(`.sh-cell[data-row="${row}"][data-col="${column}"]`);
        const trayPiece = piece => screen.locator(`.sh-piece[data-piece="${piece}"]`);
        const placed = () => screen.locator('.sh-cell.sh-filled').count();
        const status = screen.locator('.sd-status');
        const button = label => screen.getByRole('button', {name: label, exact: true});
        const pressed = (piece, value) => page.waitForFunction(([piece, value]) =>
            document.querySelector(`.sh-piece[data-piece="${piece}"]`)?.getAttribute('aria-pressed') === value, [piece, value]);
        await noSideScroll('Shapes');

        // The board, the tray and the buttons stay inside the window, with square cells.
        const box = await screen.locator('.sh-board').boundingBox();
        const pad = await screen.locator('.sh-pad').boundingBox();
        const height = await page.evaluate(() => innerHeight);
        assert.ok(pad.y + pad.height <= height + 1, `${name}: buttons below the window (${pad.y + pad.height} > ${height})`);
        assert.ok(box.y + box.height <= pad.y, `${name}: board overlaps the buttons`);
        const one = await cell(0, 0).boundingBox();
        const sizes = await page.evaluate(() => {
            const style = element => getComputedStyle(document.querySelector(element));
            return ['.sh-play', '.sh-board', '.sh-row', '.sh-cell'].map(element => [element, style(element).width, style(element).gridTemplateColumns,
                style(element).getPropertyValue('--sh-cell')].join(' ')).join(' | ');
        });
        assert.ok(Math.abs(one.width - one.height) < 1.5 && one.width >= 28, `${name}: cells are ${one.width} by ${one.height}: ${sizes}`);
        const trayFits = what => page.waitForFunction(() => { const tray = document.querySelector('.sh-tray'); return tray.scrollHeight <= tray.clientHeight + 1; }, null, {timeout: 3000})
            .catch(() => assert.fail(name + ': the tray cuts pieces off ' + what));
        await trayFits('at the start');
        await shot('2-start');

        // Turns the picked piece to its solution's orientation with the buttons (or keys).
        const orient = async (orientation, keys) => {
            if (orientation >= 4) keys ? await page.keyboard.press('f') : await button('Flip').click();
            for (let turn = 0; turn < orientation % 4; turn++) keys ? await page.keyboard.press('r') : await button('Turn').click();
        };
        const isPlaced = piece => page.waitForFunction(([cells, piece]) => cells.every(([r, c]) =>
            document.querySelector(`.sh-cell[data-row="${r}"][data-col="${c}"]`)?.dataset.piece === String(piece)), [today.pieces[piece].cells, piece]);

        // Tap: pick a piece, turn it, tap its square.
        assert.equal(await button('Turn').getAttribute('aria-disabled'), 'true', name + ': Turn waits for a piece');
        await trayPiece(0).click();
        await pressed(0, 'true');
        await orient(today.pieces[0].orientation, false);
        const padBefore = await screen.locator('.sh-pad').boundingBox();
        await cell(...today.pieces[0].first).click();
        await isPlaced(0);
        await status.getByText(`Piece 1 placed. 1 of ${pieces} placed.`).waitFor();
        const padAfter = await screen.locator('.sh-pad').boundingBox();
        assert.ok(Math.abs(padAfter.y - padBefore.y) < 1 && Math.abs(padAfter.height - padBefore.height) < 1,
            `${name}: the buttons moved when a piece was placed (${padBefore.y}/${padBefore.height} to ${padAfter.y}/${padAfter.height})`);
        // Every piece in the tray is whole: the tray never needs scrolling.
        await trayFits('after a piece is placed');

        // Tapping a placed piece picks it; Take back returns it to the tray, and it can be placed again.
        await cell(...today.pieces[0].first).click();
        await button('Take back').click();
        await trayPiece(0).waitFor();
        assert.equal(await placed(), 0, name + ': Take back empties the board');
        // The piece stays picked, ready for another square.
        await pressed(0, 'true');
        await cell(...today.pieces[0].first).click();
        await isPlaced(0);

        // Clear board puts every piece back and hands focus to the tray; no outline is left on the board.
        if (pieces > 1 && !name.includes('iphone') && !name.includes('android')) {
            await trayPiece(pieces - 1).click();
            await pressed(pieces - 1, 'true');
            await cell(0, 0).hover();
            await screen.locator('.sh-tray').hover();
            assert.equal(await screen.locator('.sh-preview, .sh-blocked').count(), 0, name + ': an outline stayed after the pointer left the board');
        }
        await button('Clear board').click();
        await page.waitForFunction(() => !document.querySelector('.sh-cell.sh-filled'));
        await page.waitForFunction(() => document.activeElement?.matches('.sh-piece'));
        assert.equal(await button('Clear board').getAttribute('aria-disabled'), 'true', name + ': Clear board waits for a placed piece');

        // Piece 1 keeps its turn in the tray, so it goes straight back.
        await trayPiece(0).click();
        await pressed(0, 'true');
        await cell(...today.pieces[0].first).click();
        await isPlaced(0);

        // Drag: piece 2 held by its first square and dropped on its place.
        if (pieces > 2) {
            await trayPiece(1).click();
            await pressed(1, 'true');
            await orient(today.pieces[1].orientation, false);
            await trayPiece(1).click();
            await pressed(1, 'false');
            const from = await trayPiece(1).locator('i').first().boundingBox();
            const to = await cell(...today.pieces[1].first).boundingBox();
            await page.mouse.move(from.x + from.width / 2, from.y + from.height / 2);
            await page.mouse.down();
            await page.mouse.move(to.x + to.width / 2 - 20, to.y + to.height / 2 - 20, {steps: 6});
            await page.mouse.move(to.x + to.width / 2, to.y + to.height / 2, {steps: 4});
            assert.ok(await screen.locator('.sh-drop-ok').count() > 0, name + ': the drop target lights up');
            await shot('3-dragging');
            await page.mouse.up();
            await isPlaced(1);
            assert.equal(await page.locator('.sh-ghost').count(), 0, name + ': the dragged copy is gone');
        }

        // Keyboard: Enter picks from the tray, R and F turn it, arrows move on the board and Enter places.
        if (pieces > 3) {
            await trayPiece(2).focus();
            await page.keyboard.press('Enter');
            await pressed(2, 'true');
            await orient(today.pieces[2].orientation, true);
            for (let step = 0; step < 30 && !(await page.evaluate(() => document.activeElement?.classList.contains('sh-cell'))); step++)
                await page.keyboard.press('Shift+Tab');
            const [row, column] = today.pieces[2].first;
            const at = await page.evaluate(() => [Number(document.activeElement.dataset.row), Number(document.activeElement.dataset.col)]);
            for (let r = at[0]; r !== row; r = (r + 1) % today.rows) await page.keyboard.press('ArrowDown');
            for (let c = at[1]; c !== column; c = (c + 1) % today.columns) await page.keyboard.press('ArrowRight');
            await page.waitForFunction(([r, c]) => document.activeElement?.dataset.row === String(r) && document.activeElement?.dataset.col === String(c), [row, column]);
            await page.keyboard.press('Enter');
            await isPlaced(2);
            await shot('4-playing');
        }

        // The rest by tap; the last one solves the board.
        for (let piece = 0; piece < pieces; piece++) {
            if (await trayPiece(piece).count() === 0) continue;
            await trayPiece(piece).click();
            await orient(today.pieces[piece].orientation, false);
            await cell(...today.pieces[piece].first).click();
            if (piece < pieces - 1 || await screen.locator('.sh-piece').count() > 0) await isPlaced(piece);
        }
        await page.waitForFunction(() => document.activeElement?.id === 'sh-done-title');
        await screen.locator('#sh-done-title').getByText(/^Solved in \d+:\d\d$/).waitFor();
        assert.equal(await screen.locator('.sh-cell:not(.sh-filled)').count(), 0, name + ': every square is covered');
        await page.waitForTimeout(1200);
        await shot('5-solved');
        const saved = await (await page.request.get(origin + '/fixture/fitness/list/shapes')).json();
        assert.equal(saved.length, 1, name + ': the solve reached the server');

        // Statistics.
        await page.locator('#sh-stats-open').click();
        const stats = page.getByRole('dialog', {name: 'Statistics'});
        await stats.waitFor();
        assert.deepEqual((await stats.locator('.sh-totals dd').allTextContents()).slice(0, 3), ['1', '1', '1']);
        await stats.getByRole('row', {name: new RegExp('^' + today.level + ' 1 ')}).waitFor();
        await shot('6-stats');
        await page.keyboard.press('Escape');
        await stats.waitFor({state: 'hidden'});
        await page.waitForFunction(() => document.activeElement?.id === 'sh-stats-open');

        // A new easy board: five by five, focus on the tray.
        await screen.getByRole('button', {name: 'Play a new puzzle'}).click();
        const choose = page.getByRole('dialog', {name: 'New puzzle'});
        await choose.waitFor();
        await choose.getByRole('button', {name: /^Easy\b/}).click();
        await page.waitForFunction(() => document.querySelectorAll('.sh-cell').length === 25);
        await page.waitForFunction(() => document.activeElement?.classList.contains('sh-piece'));
        await shot('7-new');
        await noSideScroll('new board');
        assert.deepEqual(errors, [], name + ': page errors');
        console.log(name + ': shapes passed');
    } finally { await browser.close(); }
}

runWithFixture(async () => {
    for (const [name, engine, options, motion] of profiles) await check(name, engine, options, motion);
}).catch(error => { console.error(error); process.exitCode = 1; });
