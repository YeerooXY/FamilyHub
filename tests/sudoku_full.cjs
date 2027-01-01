// Sudoku over the whole screen of a PC (1 Jan 2027): the button, F, Escape and Back, the size of the board, and a solved board.
// PROFILE=<start of a name> runs one alone, SHOTS=<folder> saves pictures, FAMILYHUB_LANGUAGE=hu in Hungarian. The window itself
// goes to full screen only in the Windows app, which this does not test.
const assert = require('node:assert/strict');
const path = require('node:path');
const root = path.resolve(__dirname, '..');
const {chromium, webkit, devices} = require(require.resolve('playwright', {paths: [root, path.resolve(root, '../agent-dock')]}));
const {origin, runWithFixture, fixturePage} = require('./music_popup_unification.cjs');
const hu = process.env.FAMILYHUB_LANGUAGE === 'hu', strings = hu ? require('../clients/FamilyHub.App/wwwroot/strings.hu.json') : {};
const t = text => strings[text] ?? text;
const profiles = [
    ['windows', chromium, {viewport: {width: 1280, height: 720}, colorScheme: 'dark'}], ['wide', chromium, {viewport: {width: 2000, height: 1100}, colorScheme: 'light'}],
    ['tight', chromium, {viewport: {width: 900, height: 560}, colorScheme: 'light'}], ['high', chromium, {viewport: {width: 1000, height: 1300}, colorScheme: 'dark'}],
    ['mac', webkit, {viewport: {width: 1280, height: 800}, colorScheme: 'light', reducedMotion: 'reduce'}],
    ['android', chromium, {...devices['Pixel 7'], colorScheme: 'dark'}], ['iphone', webkit, {...devices['iPhone 13'], colorScheme: 'light'}]
];

async function check(name, engine, options) {
    const browser = await engine.launch();
    try {
        const page = await fixturePage(browser, options), errors = [];
        page.on('pageerror', error => errors.push(error.message));
        const shot = label => process.env.SHOTS ? page.screenshot({path: path.join(process.env.SHOTS, `${name}-${label}${hu ? '-hu' : ''}.png`)}) : null;
        await page.request.post(origin + '/fixture/startup/default');
        await page.goto(origin);
        await page.locator('.hub-games, [data-app="Games"]').or(page.getByRole('button', {name: new RegExp('^' + t('Games') + '\\b')})).first().click();
        await page.getByRole('button', {name: /^Sudoku/}).click();
        await page.waitForFunction(() => document.querySelectorAll('.sd-cell').length === 81 && document.querySelector('.sudoku').dataset.theme);
        const button = page.locator('#sd-full');
        if (options.isMobile) {
            assert.equal(await button.isVisible(), false, name + ': a phone has no full-screen button');
            await page.locator('.sd-cell').first().focus();
            await page.keyboard.press('f');
            await page.waitForTimeout(300);
            assert.equal(await page.locator('.sudoku[data-full]').count(), 0);
            return console.log('ok', name);
        }
        const until = on => page.waitForFunction(on => Boolean(document.querySelector('.sudoku[data-full]')) === on, on, {timeout: 5000}).then(() => page.waitForTimeout(350));
        const look = () => page.evaluate(() => {
            const seen = node => node && node.getClientRects().length && getComputedStyle(node).clip === 'auto', rect = node => { const {left, top, right, bottom, width, height} = node.getBoundingClientRect(); return {left, top, right, bottom, width, height}; };
            const parts = ['.sd-header', '.sd-context', '.sd-status', '.sd-result', '.sd-pad', '.sd-finish'].flatMap(name => [...document.querySelectorAll('.sudoku ' + name)].filter(seen).map(node => ({name, ...rect(node)})));
            return {grid: rect(document.querySelector('.sd-grid')), parts, high: innerHeight, wide: innerWidth, focus: document.activeElement.id || document.activeElement.className, header: Boolean(seen(document.querySelector('.app-header'))),
                over: [document.documentElement.scrollWidth - innerWidth, document.querySelector('main').scrollHeight - document.querySelector('main').clientHeight],
                small: [...document.querySelectorAll('.sudoku .sd-shell button:not(.sd-cell)')].filter(seen).filter(node => node.getBoundingClientRect().height < 44).map(node => node.textContent.trim()),
                cut: [...document.querySelectorAll('.sudoku .sd-tool, .sudoku .sd-chip')].filter(seen).filter(node => node.scrollWidth > node.clientWidth + 1).map(node => node.textContent.trim())};
        });
        const beside = options.viewport.width >= options.viewport.height; // on an upright screen the buttons stay below
        const fits = async label => {
            const now = await look();
            await shot(label);
            assert.ok(now.grid.top >= 0 && now.grid.bottom <= now.high && now.grid.left >= 0, `${name} ${label}: the board leaves the window`);
            assert.ok(Math.abs(now.grid.width - now.grid.height) < 1, `${name} ${label}: the board is not square`);
            assert.ok(now.grid.height >= (beside ? Math.min(now.high - 40, now.wide - 450) : Math.min(now.wide - 50, now.high - 340)), `${name} ${label}: the board is only ${now.grid.height} px`);
            for (const part of now.parts) assert.ok((beside ? part.left >= now.grid.right + 8 : part.left >= 0 && (part.bottom <= now.grid.top + 1 || part.top >= now.grid.bottom - 1)) && part.right <= now.wide && part.top >= 0 && part.bottom <= now.high + .5, `${name} ${label}: ${part.name} does not fit ${JSON.stringify(part)}`);
            for (let at = 1; at < now.parts.length; at++) assert.ok(now.parts[at].top >= now.parts[at - 1].bottom - 1, `${name} ${label}: ${now.parts[at].name} lies over ${now.parts[at - 1].name}`);
            assert.ok(now.over.every(more => more <= 0), `${name} ${label}: it scrolls ${now.over}`);
            assert.deepEqual([now.cut, now.small, now.header], [[], [], false], `${name} ${label}: cut words, small buttons or the app's bar`);
            return now;
        };
        const before = await look();
        assert.equal(await button.getAttribute('aria-label'), t('Full screen (F)'));
        await button.focus();
        await page.keyboard.press('Enter');
        await until(true);
        const now = await fits('full');
        assert.ok(now.grid.height > before.grid.height + 60, `${name}: the board grew from ${before.grid.height} to ${now.grid.height} px`);
        assert.equal(now.focus, 'sd-full', name + ': focus left the button');
        assert.equal(await button.getAttribute('aria-label'), t('Exit full screen (F)'));

        // All nine notes in one square, and a window on top: Escape closes the window first.
        const free = await page.evaluate(() => [...document.querySelectorAll('.sd-cell')].findIndex(cell => !cell.querySelector('.sd-digit')));
        await page.locator('.sd-cell').nth(free).click();
        await page.keyboard.press('n');
        for (const digit of '123456789') await page.keyboard.press(digit);
        await page.waitForFunction(at => [...document.querySelectorAll('.sd-cell')][at].querySelector('.sd-notes')?.textContent === '123456789', free);
        await fits('notes');
        // The squares have no label under the pointer or the focus; the other buttons keep theirs.
        await page.locator('.sd-cell').nth(free).hover();
        await page.waitForTimeout(200);
        assert.equal(await page.locator('.app-tooltip.is-visible').count(), 0, name + ': a square shows a label');
        assert.match(await page.locator('.sd-cell').nth(free).getAttribute('aria-label'), /\d/, name + ': the square lost its name for screen readers');
        await button.hover();
        await page.locator('.app-tooltip.is-visible').waitFor();
        await page.locator('#sd-help-open').click();
        await page.locator('dialog[open]').waitFor();
        await page.keyboard.press('Escape');
        await page.waitForFunction(() => !document.querySelector('dialog[open]'));
        assert.equal(await page.locator('.sudoku[data-full]').count(), 1, name + ': Escape in a window left the full screen too');
        await page.keyboard.press('Escape');
        await until(false);
        const back = await look();
        assert.ok(Math.abs(back.grid.height - before.grid.height) < 1, name + ': the board did not return to its size');
        assert.notEqual(back.focus, '', name + ': focus fell to the page');
        await page.keyboard.press('f');
        await until(true);
        assert.equal(await page.evaluate(() => window.sudokuBack()), true);
        await until(false);
        assert.equal(await page.evaluate(() => window.sudokuBack()), false, name + ': Back is caught without a full screen');
        // Quick presses end where the last one leaves it, without an error.
        for (let at = 0; at < 3; at++) await button.click();
        await until(true);

        // Solved in full screen: the result and its button stand beside the board.
        await page.locator('.sd-cell').nth(free).click();
        await page.keyboard.press('n');
        const digits = await page.locator('.sd-cell').evaluateAll(cells => cells.map(cell => Number(cell.querySelector('.sd-digit')?.textContent ?? 0)));
        const fill = cells => {
            let best = -1, choices = null;
            for (let i = 0; i < 81; i++) if (!cells[i]) {
                const can = [1, 2, 3, 4, 5, 6, 7, 8, 9].filter(d => !cells.some((v, k) => v === d && (Math.floor(k / 9) === Math.floor(i / 9) || k % 9 === i % 9 || Math.floor(k / 27) === Math.floor(i / 27) && Math.floor(k % 9 / 3) === Math.floor(i % 9 / 3))));
                if (!choices || can.length < choices.length) [best, choices] = [i, can];
            }
            if (best < 0) return true;
            for (const d of choices) { cells[best] = d; if (fill(cells)) return true; }
            cells[best] = 0;
            return false;
        };
        const solution = [...digits];
        assert.ok(fill(solution));
        await page.evaluate(async ([given, solved]) => {
            for (let cell = 0; cell < 81; cell++) if (!given[cell]) {
                document.querySelector(`.sd-cell[data-cell="${cell}"]`).click();
                document.querySelectorAll('.sd-key')[solved[cell] - 1].click();
                await new Promise(done => setTimeout(done, 12));
            }
        }, [digits, solution]);
        await page.locator('.sd-result').waitFor();
        await page.waitForTimeout(3300);
        const solved = await fits('solved');
        assert.ok(Math.abs(solved.grid.width - now.grid.width) < 1, name + ': the solved board changed its size');
        assert.deepEqual(errors, []);
        console.log('ok', name, hu ? 'hu' : '', Math.round(before.grid.height), '->', Math.round(now.grid.height));
    } finally { await browser.close(); }
}

runWithFixture(async () => {
    const only = process.env.PROFILE ?? '';
    for (const [name, engine, options] of profiles) if (name.startsWith(only)) await check(name, engine, options);
}).catch(error => { console.error(error); process.exitCode = 1; });
