// Shapes' Hint button and the number of solutions (owner, 25 Dec 2026) on the four default browser profiles: a place for the picked piece,
// a tap inside it, a drag into it, the H key, a piece that may stay, a piece that has to come off, hints all the way to the solution, and
// the room five tools and one more chip need at several sizes. FAMILYHUB_LANGUAGE=hu runs it in Hungarian. The start of a profile's name
// as an argument runs that one alone; HINT_CAPTURE keeps screenshots.
const assert = require('node:assert/strict');
const path = require('node:path');
const root = path.resolve(__dirname, '..');
const {chromium, webkit, devices} = require(require.resolve('playwright', {paths: [root, path.resolve(root, '../agent-dock')]}));
const {origin, runWithFixture, fixturePage} = require('./music_popup_unification.cjs');
const capture = process.env.HINT_CAPTURE;
const texts = process.env.FAMILYHUB_LANGUAGE === 'hu' ? require('../clients/FamilyHub.App/wwwroot/strings.hu.json') : {};
const t = (key, ...values) => (texts[key] ?? key).replace(/\{(\d)\}/g, (_, at) => values[at]);

const profiles = [
    ['windows-chromium', chromium, {viewport: {width: 1280, height: 720}}, 'no-preference'],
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
        const shot = async label => { if (capture) await page.screenshot({path: path.join(capture, `${name}${texts.Hint ? '-hu' : ''}-${label}.png`)}); };
        await page.waitForTimeout(1000);
        await page.request.post(origin + '/fixture/startup/default');
        await page.request.post(origin + '/fixture/fitness/reset');
        await page.request.post(origin + '/fixture/preferences/forget/shapes-');
        // Friday 25 December 2026 is a medium board with seven pieces and twenty solutions; June has solved it.
        await page.request.post(origin + '/fixture/word-families/time?utc=' + encodeURIComponent('2026-12-25T10:00:00Z'));
        await page.request.post(origin + '/fixture/shapes/solve/june/0');
        await page.goto(origin);
        await page.evaluate(() => localStorage.clear());
        await page.getByRole('button', {name: new RegExp('^' + t('Games') + '\\b')}).click();
        await page.locator('.hub-shapes').click();

        const screen = page.locator('.shapes'), status = screen.locator('.sd-status'), hint = screen.locator('#sh-hint');
        const trayPiece = piece => screen.locator(`.sh-piece[data-piece="${piece}"]`);
        const cell = ([row, column]) => screen.locator(`.sh-cell[data-row="${row}"][data-col="${column}"]`);
        const button = label => screen.getByRole('button', {name: t(label), exact: true});
        const hinted = () => page.evaluate(() => [...document.querySelectorAll('.sh-hint')].map(one => [Number(one.dataset.row), Number(one.dataset.col)]));
        const covered = piece => page.evaluate(piece => [...document.querySelectorAll(`.sh-cell[data-piece="${piece}"]`)].map(one => [Number(one.dataset.row), Number(one.dataset.col)]), piece);
        const shape = squares => { const [top, left] = [0, 1].map(axis => Math.min(...squares.map(square => square[axis]))); return squares.map(([row, column]) => `${row - top},${column - left}`).sort().join(';'); };
        const placedOn = (piece, squares) => page.waitForFunction(([piece, squares]) => squares.every(([row, column]) =>
            document.querySelector(`.sh-cell[data-row="${row}"][data-col="${column}"]`).dataset.piece === String(piece)), [piece, squares]);
        const shows = count => page.waitForFunction(count => document.querySelectorAll('.sh-hint').length === count, count);
        await page.waitForFunction(() => document.querySelectorAll('.sh-cell').length === 36);
        await screen.locator('.sh-solutions').getByText(t('{0} solutions', 20), {exact: true}).waitFor();
        await page.waitForTimeout(700);
        await shot('1-start');

        // The picked piece turns to the way it goes in, and its place shows on the board. Nothing on the screen moves.
        const boxes = () => page.evaluate(() => ['.sd-context', '.sh-board', '.sh-tray', '.sh-pad'].map(one => { const box = document.querySelector(one).getBoundingClientRect(); return [box.x, box.y, box.width, box.height].map(Math.round).join(' '); }));
        await trayPiece(0).click();
        const before = await boxes();
        await hint.click();
        await shows(5);
        assert.deepEqual(await boxes(), before, name + ': the screen moved for a hint');
        const first = await hinted();
        assert.equal((await trayPiece(0).getAttribute('data-cells')).split(';').sort().join(';'), shape(first), name + ': the piece is turned the way it goes in');
        assert.ok((await status.textContent()).startsWith(t('Hint: piece {0} goes here. {1}', 1, '')), name + ': the place is read out: ' + await status.textContent());
        assert.equal(await cell(first[0]).getAttribute('aria-label'), t('{0}: hint', t('Row {0}, column {1}', first[0][0] + 1, first[0][1] + 1)));
        if (!name.includes('webkit')) assert.equal(await page.evaluate(() => document.activeElement?.id), 'sh-hint', name + ': the button keeps the focus');
        await page.waitForTimeout(options.isMobile ? 300 : 2300);
        await shot('2-hint');
        // Asked again it is the same place, and it stays while the piece is turned.
        await hint.click();
        await button('Turn').click();
        assert.deepEqual(await hinted(), first, name + ': the same hint again');
        // A tap on any of its squares puts the piece exactly there.
        await cell(first.at(-1)).click();
        await placedOn(0, first);
        await shows(0);

        // The piece just placed may stay where it is.
        await cell(first[0]).click();
        await hint.click();
        const note = screen.locator('.sh-wait');
        await note.getByText(t('This piece can stay where it is.')).waitFor();
        await shot('3-may-stay');
        await trayPiece(1).click();
        await note.waitFor({state: 'detached'});

        // The H key on a tray piece, then a drag into the place it shows. Picking another piece takes the place away.
        await trayPiece(1).click();
        await trayPiece(1).focus();
        await page.keyboard.press('h');
        await shows(5);
        await trayPiece(2).click();
        await shows(0);
        await trayPiece(1).focus();
        await page.keyboard.press('Enter');
        await page.keyboard.press('h');
        await shows(5);
        const second = await hinted();
        await page.waitForTimeout(300); // The turn in the tray has ended.
        const cells = (await trayPiece(1).getAttribute('data-cells')).split(';').map(pair => pair.split(',').map(Number));
        const [top, left] = [0, 1].map(axis => Math.min(...second.map(square => square[axis])));
        const from = await trayPiece(1).locator('i').first().boundingBox(), to = await cell([cells[0][0] + top, cells[0][1] + left]).boundingBox();
        await page.mouse.move(from.x + from.width / 2, from.y + from.height / 2);
        await page.mouse.down();
        await page.mouse.move(to.x + to.width / 2 - 15, to.y + to.height / 2 - 15, {steps: 6});
        await page.mouse.move(to.x + to.width / 2, to.y + to.height / 2, {steps: 3});
        assert.equal(await screen.locator('.sh-hint.sh-drop-ok').count(), 5, name + ': the place stays while its piece is dragged there');
        await page.mouse.up();
        await placedOn(1, second);
        await shows(0);
        await page.waitForTimeout(450);

        // The straight piece in the middle fits, but no solution has it there: it is marked, and the line below says what to do.
        await button('Clear all').click();
        await page.waitForFunction(() => document.querySelectorAll('.sh-piece:not(.sh-returning)').length === 7);
        await page.waitForTimeout(500);
        await trayPiece(5).click();
        if ((await trayPiece(5).getAttribute('data-cells')).split(';').every(pair => pair.startsWith('0,'))) await button('Turn').click();
        await cell([2, 2]).click();
        await placedOn(5, [[0, 2], [1, 2], [2, 2], [3, 2], [4, 2]]);
        await hint.click();
        await note.getByText(t("The board can't be filled while the marked piece is there. Take it back.")).waitFor();
        assert.deepEqual(await page.evaluate(() => [...new Set([...document.querySelectorAll('.sh-misplaced')].map(one => one.dataset.piece))]), ['5'], name + ': the piece in the way is marked');
        assert.ok(await note.evaluate(one => { const [text, tray] = [one.getBoundingClientRect(), one.parentElement.getBoundingClientRect()]; return text.y >= tray.y - 1 && text.bottom <= tray.bottom + 1 && one.scrollHeight <= one.clientHeight + 1; }), name + ': the line fits');
        await page.waitForTimeout(500);
        await shot('4-in-the-way');
        await cell([2, 2]).click();
        assert.equal(await screen.locator('.sh-misplaced').count(), 5, name + ': the mark stays until the piece moves');
        await button('Take back').click();
        await note.waitFor({state: 'detached'});
        assert.equal(await screen.locator('.sh-misplaced').count(), 0);
        await trayPiece(5).click();

        // Nothing picked: each hint picks a piece. The keyboard goes from the button to the place and Enter puts the piece down.
        for (let left = 7; left > 0; left--) {
            if (left % 2) await hint.click();
            else { await hint.focus(); await page.keyboard.press('Enter'); }
            await page.waitForFunction(() => document.querySelector('.sh-hint') && document.querySelector('.sh-piece[aria-pressed="true"]'));
            const place = await hinted();
            if (left === 6) {
                for (let step = 0; step < 20 && !(await page.evaluate(() => document.activeElement?.classList.contains('sh-cell'))); step++) await page.keyboard.press('Shift+Tab');
                assert.ok(await page.evaluate(() => document.activeElement.classList.contains('sh-hint')), name + ': the keyboard is at the place shown');
                await page.keyboard.press('Enter');
            } else await cell(place[0]).click();
            await page.waitForFunction(left => document.querySelectorAll('.sh-piece').length === left && !document.querySelector('.sh-hint'), left - 1);
        }
        await page.waitForFunction(() => document.activeElement?.id === 'sh-done-title');
        const title = await screen.locator('#sh-done-title').textContent();
        const pattern = t('Solved in {0} with {1} hints', '#', 12).replace('#', '\\d+:\\d\\d');
        assert.match(title, new RegExp('^' + pattern + '$'), name + ': the result names the hints');
        await screen.locator('.sh-solver').filter({hasText: 'June'}).waitFor();
        assert.ok((await screen.locator('.sh-solver').first().textContent()).endsWith(t('{0} hints', 12)), name + ': the family sees the hints');
        await page.waitForTimeout(1200);
        await shot('5-solved');
        const saved = await (await page.request.get(origin + '/fixture/fitness/list/shapes')).json();
        assert.equal(saved.find(entry => entry.data.seed === 'daily-2026-12-25-medium').data.hints, 12, name + ': the hints reached the server');
        await page.locator('#sh-stats-open').click();
        const medium = page.locator('.sh-levels tbody tr').nth(1);
        await medium.waitFor();
        assert.deepEqual(await medium.locator('td').allTextContents(), ['1', '-', '-'], name + ': a time with hints is not a best time');
        await page.keyboard.press('Escape');
        await page.waitForFunction(() => document.activeElement?.id === 'sh-stats-open');

        // Room: a free board with its Share button has the longest row of chips. Names and chips stay apart, inside the window and whole.
        await page.locator('#sh-new-open').click();
        await page.getByRole('dialog').getByRole('group', {name: t('Free play')}).getByRole('button').nth(1).click();
        await page.waitForFunction(() => document.querySelectorAll('.sh-cell').length === 36 && document.querySelector('.sh-solutions') && !document.querySelector('dialog[open]'));
        const sizes = options.isMobile ? [[320, 568], [360, 640], [390, 664], [412, 839], [667, 375], [750, 342], [844, 390]] : [[1280, 720], [2000, 1000], [900, 600]];
        for (const [width, height] of sizes) {
            await page.setViewportSize({width, height});
            await page.waitForTimeout(400);
            const problems = await page.evaluate(() => {
                const wrong = [], box = element => element.getBoundingClientRect(), text = element => { const range = document.createRange(); range.selectNodeContents(element); return range.getBoundingClientRect(); };
                if (document.documentElement.scrollWidth > document.documentElement.clientWidth) wrong.push('scrolls sideways');
                const rows = [['chip', [...document.querySelectorAll('.sd-context > *')].filter(one => box(one).width), 0], ['tool', [...document.querySelectorAll('.sh-pad .sd-tool > span')], 2]];
                // Every tool on one line; a chip is measured whole, because Share shows only its picture on a phone.
                if (new Set([...document.querySelectorAll('.sh-pad .sd-tool')].map(tool => Math.round(box(tool).top))).size > 1) wrong.push('the tools take two lines');
                for (const [what, all, gap] of rows) all.forEach((one, at) => {
                    const measure = what === 'chip' ? box : text, own = measure(one), next = all[at + 1] && measure(all[at + 1]);
                    if (own.left < 0 || own.right > innerWidth) wrong.push(`${what} ${one.textContent.trim()} leaves the window`);
                    if (own.height > 2.4 * parseFloat(getComputedStyle(one).fontSize)) wrong.push(`${what} ${one.textContent.trim()} wraps`);
                    if (next && next.top < own.bottom - 2 && next.left - own.right < gap) wrong.push(`${what}s ${one.textContent.trim()} and ${all[at + 1].textContent.trim()} touch: ${(next.left - own.right).toFixed(1)}`);
                });
                for (const tool of document.querySelectorAll('.sh-pad .sd-tool')) if (box(tool).height < 44 || box(tool).width < 44 || box(tool).bottom > innerHeight + 1) wrong.push('tool ' + tool.textContent.trim() + ' ' + JSON.stringify(box(tool)));
                const tray = document.querySelector('.sh-tray');
                if (tray.scrollHeight > tray.clientHeight + 1) wrong.push('the tray is cut off');
                if (box(document.querySelector('.sh-cell')).width < 24) wrong.push('squares of ' + box(document.querySelector('.sh-cell')).width);
                return wrong;
            });
            await shot(`6-room-${width}`);
            assert.deepEqual(problems, [], `${name} at ${width} x ${height}`);
        }
        assert.deepEqual(errors, [], name + ': page errors');
        console.log(name + ': hints passed');
    } finally { await browser.close(); }
}

runWithFixture(async () => {
    const only = process.argv[2];
    for (const [name, engine, options, motion] of profiles.filter(([name]) => !only || name.startsWith(only))) await check(name, engine, options, motion);
}).catch(error => { console.error(error); process.exitCode = 1; });
