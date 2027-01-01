// Shapes on the four default browser profiles: the Games tile, layout, picking and placing by tap, by drag and by keyboard,
// turning and flipping, taking a piece back, barriers, keys while dragging, a full solve, the order of the shapes for the family,
// statistics, an earlier board, the next day and a new board. Set SHAPES_CAPTURE to keep screenshots
// and SHAPES_PROFILES (comma separated) to run only some profiles.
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
        // Saturday 19 December 2026 is a hard board with four barriers. June has solved it, and Alex solved the two days before.
        await page.request.post(origin + '/fixture/word-families/time?utc=' + encodeURIComponent('2026-12-19T10:00:00Z'));
        await page.request.post(origin + '/fixture/shapes/solve/june/0');
        await page.request.post(origin + '/fixture/shapes/solve/fixture/1');
        await page.request.post(origin + '/fixture/shapes/solve/fixture/2');
        const desktop = !options.isMobile;
        const today = await (await page.request.get(origin + '/fixture/shapes/today')).json();
        assert.ok(today.blocked.length > 0, 'the fixture day has barriers');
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
        // Every piece's place in the tray, so a turn, a flip or a placed piece can be shown to leave the others alone.
        const places = () => page.evaluate(() => [...document.querySelectorAll('.sh-slot')].map(slot => {
            const box = slot.getBoundingClientRect();
            return [box.x, box.y, box.width, box.height].map(Math.round).join(' ');
        }));
        const button = label => screen.getByRole('button', {name: label, exact: true});
        const pressed = (piece, value) => page.waitForFunction(([piece, value]) =>
            document.querySelector(`.sh-piece[data-piece="${piece}"]`)?.getAttribute('aria-pressed') === value, [piece, value]);
        await noSideScroll('Shapes');
        // Messages are only read out (owner, 20 Dec 2026): the line stays for screen readers and is not painted.
        const silent = async label => assert.ok(await status.evaluate(line => {
            const box = line.getBoundingClientRect();
            return box.width < 2 && box.height < 2 && getComputedStyle(line).clipPath === 'inset(50%)';
        }), `${name}: ${label} shows a message`);
        await silent('the start');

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

        // Barriers: drawn on their squares, named for screen readers, and no piece goes on them.
        assert.deepEqual(await page.evaluate(() => [...document.querySelectorAll('.sh-wall')].map(wall => wall.dataset.row + ',' + wall.dataset.col).sort()),
            today.blocked.map(wall => wall.join(',')).sort(), name + ': barriers are on their squares');
        assert.match(await cell(...today.blocked[0]).getAttribute('aria-label'), /: barrier$/);
        await trayPiece(0).click();
        await pressed(0, 'true');
        await cell(...today.blocked[0]).click();
        await status.getByText('A barrier is on that square.').waitFor();
        await silent('a barrier');
        assert.equal(await placed(), 0, name + ': a piece went on a barrier');
        await trayPiece(0).click();
        await pressed(0, 'false');

        // Key hints sit on the buttons where there is a keyboard, and only there.
        assert.equal(await screen.locator('.sh-pad kbd').first().isVisible(), desktop, name + ': key hints');

        // Turning and flipping moves nothing else: every piece keeps its place, and the turned one stays inside its own.
        const settled = await places();
        assert.equal(settled.length, pieces);
        for (let piece = 0; piece < pieces; piece++) {
            await trayPiece(piece).click();
            await pressed(piece, 'true');
            for (const label of ['Turn', 'Flip', 'Turn', 'Turn', 'Flip', 'Turn']) {
                await button(label).click();
                assert.deepEqual(await places(), settled, `${name}: ${label} on piece ${piece + 1} moved the tray`);
            }
            const inside = await page.waitForFunction(piece => {
                const shape = document.querySelector(`.sh-piece[data-piece="${piece}"] .sh-shape`);
                if (shape.getAnimations().length) return null;
                const [inner, outer] = [shape.getBoundingClientRect(), document.querySelector(`.sh-piece[data-piece="${piece}"]`).getBoundingClientRect()];
                return {fits: inner.width <= outer.width && inner.height <= outer.height + .5,
                    centred: Math.abs(inner.x + inner.width / 2 - outer.x - outer.width / 2) < 1 && Math.abs(inner.y + inner.height / 2 - outer.y - outer.height / 2) < 1};
            }, piece);
            assert.deepEqual(await inside.jsonValue(), {fits: true, centred: true}, `${name}: piece ${piece + 1} in its place`);
        }
        await trayPiece(pieces - 1).click();
        await pressed(pieces - 1, 'false');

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
        await cell(...today.pieces[0].held).click();
        await isPlaced(0);
        assert.deepEqual(await places(), settled, name + ': placing a piece moved the others');
        await status.getByText(`Piece 1 placed. 1 of ${pieces} placed.`).waitFor();
        await silent('a placed piece');
        const padAfter = await screen.locator('.sh-pad').boundingBox();
        assert.ok(Math.abs(padAfter.y - padBefore.y) < 1 && Math.abs(padAfter.height - padBefore.height) < 1,
            `${name}: the buttons moved when a piece was placed (${padBefore.y}/${padBefore.height} to ${padAfter.y}/${padAfter.height})`);
        // Every piece in the tray is whole: the tray never needs scrolling.
        await trayFits('after a piece is placed');

        // Tapping a placed piece picks it; Take back returns it to the tray, and it can be placed again.
        await cell(...today.pieces[0].held).click();
        await button('Take back').click();
        await trayPiece(0).waitFor();
        assert.deepEqual(await places(), settled, name + ': a piece taken back moved the others');
        assert.equal(await placed(), 0, name + ': Take back empties the board');
        // The piece stays picked, ready for another square.
        await pressed(0, 'true');
        await cell(...today.pieces[0].held).click();
        await isPlaced(0);

        // Clear all puts every piece back and hands focus to the tray; no outline is left on the board.
        if (pieces > 1 && !name.includes('iphone') && !name.includes('android')) {
            await trayPiece(pieces - 1).click();
            await pressed(pieces - 1, 'true');
            await cell(0, 0).hover();
            await screen.locator('.sh-tray').hover();
            assert.equal(await screen.locator('.sh-preview, .sh-blocked').count(), 0, name + ': an outline stayed after the pointer left the board');
        }
        await button('Clear all').click();
        await page.waitForFunction(() => !document.querySelector('.sh-cell.sh-filled'));
        await page.waitForFunction(() => document.activeElement?.matches('.sh-piece'));
        assert.equal(await button('Clear all').getAttribute('aria-disabled'), 'true', name + ': Clear all waits for a placed piece');

        // Piece 1 keeps its turn in the tray, so it goes straight back.
        await trayPiece(0).click();
        await pressed(0, 'true');
        await cell(...today.pieces[0].held).click();
        await isPlaced(0);

        // Drag: piece 2 held by its first square and dropped on its place.
        if (pieces > 2) {
            await trayPiece(1).click();
            await pressed(1, 'true');
            await orient(today.pieces[1].orientation, false);
            await trayPiece(1).click();
            await pressed(1, 'false');
            // Another piece is still picked and shows its place on the board. It ends with the drag: only the piece in the hand
            // shows where it would land, in its own colour.
            await trayPiece(2).click();
            await pressed(2, 'true');
            if (desktop) {
                await cell(...today.pieces[1].first).hover();
                await screen.locator('.sh-preview, .sh-blocked').first().waitFor();
            }
            const from = await trayPiece(1).locator('i').first().boundingBox();
            const to = await cell(...today.pieces[1].first).boundingBox();
            await page.mouse.move(from.x + from.width / 2, from.y + from.height / 2);
            await page.mouse.down();
            await page.mouse.move(to.x + to.width / 2 - 20, to.y + to.height / 2 - 20, {steps: 6});
            await page.mouse.move(to.x + to.width / 2, to.y + to.height / 2, {steps: 4});
            assert.ok(await screen.locator('.sh-drop-ok').count() > 0, name + ': the drop target lights up');
            await pressed(2, 'false');
            assert.equal(await screen.locator('.sh-preview, .sh-blocked').count(), 0, name + ': an earlier pick still shows its place while another piece is dragged');
            await page.waitForFunction(piece => {
                const board = document.querySelector('.sh-board'), probe = board.appendChild(document.createElement('i'));
                probe.style.background = `color-mix(in srgb, var(--fh-piece-${piece}) 45%, var(--sh-empty))`;
                const colour = getComputedStyle(probe).backgroundColor;
                probe.remove();
                return [...document.querySelectorAll('.sh-drop-ok')].every(cell => getComputedStyle(cell).backgroundColor === colour);
            }, 1, {timeout: 5000});
            await shot('3-dragging');
            await page.mouse.up();
            await isPlaced(1);
            assert.equal(await page.locator('.sh-ghost').count(), 0, name + ': the dragged copy is gone');
            assert.ok(await page.evaluate(() => document.activeElement !== document.body), name + ': focus was lost with the dropped piece');
        }

        // With a mouse: R and F turn the piece under the pointer without picking it first, and the one in the hand while dragging.
        if (desktop) {
            const shape = piece => trayPiece(piece).getAttribute('data-cells');
            const last = pieces - 1;
            await trayPiece(last).hover();
            const dealt = await shape(last);
            for (const key of ['f', 'f', 'r', 'r', 'r', 'r']) {
                // Every turn draws the piece anew. The status line reads the same after two flips, so it cannot tell.
                const before = await trayPiece(last).locator('.sh-shape').elementHandle();
                await page.keyboard.press(key);
                await page.waitForFunction(shape => !shape.isConnected, before);
            }
            await page.waitForFunction(([piece, cells]) => document.querySelector(`.sh-piece[data-piece="${piece}"]`).dataset.cells === cells, [last, dealt]);
            await trayPiece(last).click();
            await pressed(last, 'false');

            // Held by one of its squares, turned in the hand to the solution and dropped there.
            const goal = today.pieces[last];
            const block = trayPiece(last).locator('i').first();
            const from = await block.boundingBox();
            const first = dealt.split(';')[0].split(',').map(Number);
            const all = dealt.split(';').map(pair => pair.split(',').map(Number));
            // Follow the held square through the same keys.
            let held = first, cells = all;
            const apply = key => {
                const around = ([row, column]) => key === 'f' ? [row, -column] : [column, -row];
                const moved = cells.map(around);
                const top = Math.min(...moved.map(([row]) => row)), left = Math.min(...moved.map(([, column]) => column));
                const at = around(held);
                cells = moved.map(([row, column]) => [row - top, column - left]);
                held = [at[0] - top, at[1] - left];
            };
            const same = () => {
                const top = Math.min(...goal.cells.map(([row]) => row)), left = Math.min(...goal.cells.map(([, column]) => column));
                return cells.map(String).sort().join(';') === goal.cells.map(([row, column]) => String([row - top, column - left])).sort().join(';') && [top, left];
            };
            const keys = [];
            for (const key of ['', 'r', 'r', 'r', 'f', 'r', 'r', 'r']) {
                if (key) { apply(key); keys.push(key); }
                if (same()) break;
            }
            const corner = same();
            assert.ok(corner, 'the solution is a turn or flip of the dealt piece');
            await page.mouse.move(from.x + from.width / 2, from.y + from.height / 2);
            await page.mouse.down();
            const board = await cell(corner[0] + held[0], corner[1] + held[1]).boundingBox();
            await page.mouse.move(board.x + board.width / 2 + 12, board.y + board.height / 2 + 12, {steps: 6});
            for (const key of keys) await page.keyboard.press(key);
            await page.mouse.move(board.x + board.width / 2, board.y + board.height / 2, {steps: 3});
            assert.equal(await screen.locator('.sh-drop-ok').count(), goal.cells.length, name + ': the turned piece shows where it lands');
            await page.mouse.up();
            await isPlaced(last);
            // Escape lets a dragged piece go without moving it.
            const lifted = await cell(...goal.held).boundingBox();
            await page.mouse.move(lifted.x + 10, lifted.y + 10);
            await page.mouse.down();
            await page.mouse.move(lifted.x + 60, lifted.y + 40, {steps: 4});
            await page.locator('.sh-ghost').waitFor({state: 'attached'});
            await page.keyboard.press('Escape');
            assert.equal(await page.locator('.sh-ghost').count(), 0, name + ': Escape ends the drag');
            await page.mouse.up();
            await isPlaced(last);
            await page.waitForTimeout(450);
        }

        // Keyboard: Enter picks from the tray, R and F turn it, arrows move on the board and Enter places.
        if (pieces > 3) {
            await trayPiece(2).focus();
            await page.keyboard.press('Enter');
            await pressed(2, 'true');
            await orient(today.pieces[2].orientation, true);
            for (let step = 0; step < 30 && !(await page.evaluate(() => document.activeElement?.classList.contains('sh-cell'))); step++)
                await page.keyboard.press('Shift+Tab');
            const [row, column] = today.pieces[2].held;
            const at = await page.evaluate(() => [Number(document.activeElement.dataset.row), Number(document.activeElement.dataset.col)]);
            for (let r = at[0]; r !== row; r = (r + 1) % today.rows) await page.keyboard.press('ArrowDown');
            for (let c = at[1]; c !== column; c = (c + 1) % today.columns) await page.keyboard.press('ArrowRight');
            await page.waitForFunction(([r, c]) => document.activeElement?.dataset.row === String(r) && document.activeElement?.dataset.col === String(c), [row, column], {timeout: 5000})
                .catch(async () => assert.fail(`${name}: the arrows went from ${at} to ${await page.evaluate(() => document.activeElement.outerHTML.slice(0, 200))}, not to ${row},${column}`));
            await page.keyboard.press('Enter');
            await isPlaced(2);
            await shot('4-playing');
        }

        // The rest by tap; the last one solves the board.
        const playing = await screen.locator('.sh-board').boundingBox();
        for (let piece = 0; piece < pieces; piece++) {
            if (await trayPiece(piece).count() === 0) continue;
            await trayPiece(piece).click();
            await orient(today.pieces[piece].orientation, false);
            await cell(...today.pieces[piece].held).click();
            if (piece < pieces - 1 || await screen.locator('.sh-piece').count() > 0) await isPlaced(piece);
        }
        await page.waitForFunction(() => document.activeElement?.id === 'sh-done-title');
        await screen.locator('#sh-done-title').getByText(/^Solved in \d+:\d\d$/).waitFor();
        assert.equal(await screen.locator('.sh-cell:not(.sh-filled):not(.sh-wall)').count(), 0, name + ': every free square is covered');
        await page.waitForTimeout(1200);

        // The order of the shapes, for you and for June.
        const june = screen.locator('.sh-solver').filter({hasText: 'June'});
        await june.waitFor();
        await shot('5-solved');
        const steps = screen.locator('.sh-step b');
        const filled = () => page.evaluate(() => [...new Set([...document.querySelectorAll('.sh-cell.sh-filled')].map(cell => Number(cell.dataset.piece)))].sort((a, b) => a - b));
        const atStep = count => steps.getByText(`${count} of ${pieces}`, {exact: true}).waitFor();
        await atStep(pieces);
        // The result stands where the tray was, so the board keeps its place and its size.
        const solvedBoard = await screen.locator('.sh-board').boundingBox();
        for (const side of ['x', 'y', 'width', 'height']) assert.ok(Math.abs(solvedBoard[side] - playing[side]) < 1, `${name}: the board moved when it was solved: ${JSON.stringify([playing, solvedBoard])}`);
        assert.ok(await page.evaluate(() => { const done = document.querySelector('.sh-done'); return done.scrollHeight <= done.clientHeight + 1; }), name + ': the result is cut off');
        await button('First shape').click();
        await atStep(1);
        assert.deepEqual(await filled(), [0], name + ': your first shape was piece 1');
        assert.equal(await button('Previous shape').getAttribute('aria-disabled'), 'true');
        const focusIn = () => page.evaluate(() => document.activeElement?.closest('.sh-steps, .sh-solvers') !== null && document.activeElement !== document.body);
        if (desktop && !name.includes('webkit')) assert.ok(await focusIn(), name + ': focus stays on the step button');
        await button('Next shape').click();
        await atStep(2);
        assert.equal((await filled()).length, 2);
        await shot('6-second-shape');
        await june.click();
        await atStep(pieces);
        await button('First shape').click();
        await atStep(1);
        assert.deepEqual(await filled(), [pieces - 1], name + ": June's first shape was the last piece");
        await screen.locator('.sh-step small').getByText('0:03').waitFor();
        for (let count = 2; count <= pieces; count++) { await page.keyboard.press('ArrowRight'); await atStep(count); }
        await page.keyboard.press('ArrowLeft');
        await atStep(pieces - 1);
        await shot('7-june');
        const steppedBoard = await screen.locator('.sh-board').boundingBox();
        assert.deepEqual(steppedBoard, solvedBoard, name + ': the board moved while looking back');
        const done = await screen.locator('.sh-steps').boundingBox();
        assert.ok(done.y + done.height <= height + 1 && steppedBoard.y + steppedBoard.height <= done.y, `${name}: the solved screen does not fit (${done.y + done.height} > ${height})`);
        await noSideScroll('the solved board');
        assert.equal((await screen.locator('.sh-steps button').allInnerTexts()).join('').trim(), '', name + ': the step buttons are arrows only');
        const [left, count, right] = await Promise.all(['.sh-steps button:first-child', '.sh-step', '.sh-steps button:last-child'].map(one => screen.locator(one).boundingBox()));
        assert.ok(Math.abs((left.x + left.width / 2 + right.x + right.width / 2) / 2 - count.x - count.width / 2) < 2, name + ': the count stands in the middle of the arrows');
        for (const label of ['Previous shape', 'Next shape']) {
            const target = await button(label).boundingBox();
            assert.ok(target.height >= 44 && target.width >= 44, `${name}: ${label} is ${target.width} by ${target.height}`);
        }
        const saved = await (await page.request.get(origin + '/fixture/fitness/list/shapes')).json();
        const sent = saved.find(entry => entry.data.seed === 'daily-2026-12-19-hard');
        assert.ok(sent, name + ': the solve reached the server');
        assert.equal(sent.data.steps.length, pieces, name + ': with the order of the shapes');

        // Statistics.
        await page.locator('#sh-stats-open').click();
        const stats = page.getByRole('dialog', {name: 'Statistics'});
        await stats.waitFor();
        assert.deepEqual((await stats.locator('.sh-totals dd').allTextContents()).slice(0, 3), ['3', '3', '3']);
        await stats.getByRole('row', {name: new RegExp('^' + today.level + ' 1 ')}).waitFor();
        await shot('8-stats');
        await page.keyboard.press('Escape');
        await stats.waitFor({state: 'hidden'});
        await page.waitForFunction(() => document.activeElement?.id === 'sh-stats-open');

        // An earlier board opens solved, with its own order.
        await screen.getByRole('button', {name: 'Play a new puzzle'}).click();
        const choose = page.getByRole('dialog', {name: 'New puzzle'});
        await choose.waitFor();
        await page.waitForFunction(() => document.querySelectorAll('dialog[open] .pc-board svg').length === 4);
        await shot('9-new-puzzle');
        await choose.getByRole('button', {name: 'Earlier boards'}).click();
        const earlier = page.getByRole('dialog', {name: 'Earlier boards'});
        await earlier.waitFor();
        await page.waitForFunction(() => document.activeElement?.id === 'sh-new-back');
        assert.equal(await earlier.locator('.sh-day').count(), 2, name + ': two earlier boards');
        await shot('9-earlier');
        // Match the day only: a time such as 0:18 can also contain 18.
        await earlier.getByRole('button', {name: /18 Dec|Dec 18/}).click();
        await earlier.waitFor({state: 'hidden'});
        await page.waitForFunction(() => document.querySelector('.sd-chip').textContent.includes('18') && document.activeElement?.id === 'sh-done-title');
        await button('First shape').click();
        await screen.locator('.sh-step small').getByText('0:03').waitFor();

        // Coming back to the app the next day opens that day's board.
        await page.request.post(origin + '/fixture/word-families/time?utc=' + encodeURIComponent('2026-12-20T10:00:00Z'));
        await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
        await screen.locator('.sd-chip').first().getByText("Today's puzzle").waitFor();
        await screen.locator('.sh-piece').first().waitFor();
        await page.waitForFunction(() => document.activeElement !== document.body);

        // A new easy board: five by five, focus on the tray.
        await page.locator('#sh-new-open').click();
        await choose.waitFor();
        await choose.getByRole('group', {name: 'Free play'}).getByRole('button', {name: /^Easy\b/}).click();
        await page.waitForFunction(() => document.querySelectorAll('.sh-cell').length === 25);
        await page.waitForFunction(() => document.activeElement?.classList.contains('sh-piece'));
        await shot('10-new');
        await noSideScroll('new board');
        assert.deepEqual(errors, [], name + ': page errors');
        console.log(name + ': shapes passed');
    } finally { await browser.close(); }
}

runWithFixture(async () => {
    const only = process.env.SHAPES_PROFILES?.split(',');
    for (const [name, engine, options, motion] of profiles.filter(([name]) => !only || only.includes(name))) await check(name, engine, options, motion);
}).catch(error => { console.error(error); process.exitCode = 1; });
