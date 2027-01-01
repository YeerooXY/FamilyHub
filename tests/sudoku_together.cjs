// Sudoku together (29 Dec 2026): Alex invites June, both fill one board through the server's own code, undo, checkpoint, a lost connection,
// opening the board again, and the golden ending. PROFILE=<name> runs one alone, SHOTS=<folder> saves pictures, FAMILYHUB_LANGUAGE=hu in Hungarian.
const assert = require('node:assert/strict');
const path = require('node:path');
const net = require('node:net');
const {spawn} = require('node:child_process');
const root = path.resolve(__dirname, '..');
const {chromium, webkit, devices} = require(require.resolve('playwright', {paths: [root, path.resolve(root, '../agent-dock')]}));
const {origin, runWithFixture, fixturePage} = require('./music_popup_unification.cjs');
const hu = process.env.FAMILYHUB_LANGUAGE === 'hu', strings = hu ? require('../clients/FamilyHub.App/wwwroot/strings.hu.json') : {};
const t = (text, ...values) => values.reduce((all, value, at) => all.replace(`{${at}}`, value), strings[text] ?? text);
const profiles = {
    windows: [chromium, {viewport: {width: 1280, height: 720}, colorScheme: 'dark'}], wide: [chromium, {viewport: {width: 2000, height: 1100}, colorScheme: 'light'}],
    mac: [webkit, {viewport: {width: 1280, height: 800}, colorScheme: 'light'}], android: [chromium, {...devices['Pixel 7'], colorScheme: 'dark'}],
    small: [chromium, {...devices['Pixel 7'], viewport: {width: 360, height: 740}, colorScheme: 'light'}], iphone: [webkit, {...devices['iPhone 13'], colorScheme: 'dark'}],
    side: [chromium, {...devices['Pixel 7'], viewport: {width: 750, height: 342}, colorScheme: 'dark'}], calm: [chromium, {...devices['Pixel 7'], colorScheme: 'light', reducedMotion: 'reduce'}]
};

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

async function check(name, [engine, options]) {
    const browser = await engine.launch(), errors = [];
    const shot = (page, label) => process.env.SHOTS ? page.screenshot({path: path.join(process.env.SHOTS, `${name}-${label}${hu ? '-hu' : ''}.png`)}) : null;
    const post = where => fetch(origin + where, {method: 'POST'});
    const open = async user => {
        await post('/fixture/startup/together');
        await post('/fixture/next-user/' + user);
        const page = await fixturePage(browser, options);
        page.on('pageerror', error => errors.push(error.message));
        await page.goto(origin);
        await page.locator('.hub-games, [data-app="Games"]').or(page.getByRole('button', {name: new RegExp('^' + t('Games') + '\\b')})).first().waitFor();
        return page;
    };
    const sudoku = async page => {
        await page.locator('.hub-games, [data-app="Games"]').or(page.getByRole('button', {name: new RegExp('^' + t('Games') + '\\b')})).first().click();
        await page.getByRole('button', {name: /^Sudoku/}).click();
        await page.waitForFunction(() => document.querySelectorAll('.sd-cell').length === 81 && document.querySelector('.sudoku').dataset.theme);
    };
    const digits = page => page.locator('.sd-cell').evaluateAll(cells => cells.map(cell => cell.querySelector('.sd-digit')?.textContent ?? '0').join(''));
    const cell = (page, at) => page.locator(`.sd-cell[data-cell="${at}"]`);
    const write = async (page, at, digit) => { await cell(page, at).click(); await page.locator('.sd-key').nth(digit - 1).click(); };
    const shows = (page, at, digit) => page.waitForFunction(([at, digit]) => (document.querySelector(`.sd-cell[data-cell="${at}"] .sd-digit`)?.textContent ?? '0') === String(digit), [at, digit], {timeout: 8000});
    const fits = async (page, where) => {
        const state = await page.evaluate(() => ({width: document.documentElement.scrollWidth - document.documentElement.clientWidth, body: document.activeElement === document.body,
            low: Math.max(0, ...[...document.querySelectorAll('.sudoku .sd-digits, .sudoku .st-score, .sudoku #st-again')].map(node => node.getBoundingClientRect().bottom)) - innerHeight,
            scroll: (main => main.scrollHeight - main.clientHeight)(document.querySelector('main')),
            small: [...document.querySelectorAll('dialog[open] button, .sd-header button, .sd-bar-row button, #sudoku-invite button, #st-again')].filter(node => node.offsetWidth && (node.offsetHeight < 44 || node.offsetWidth < 44)).map(node => node.id || node.textContent)}));
        assert.ok(state.width <= 0 && state.low <= .5 && state.scroll <= 1 && !state.small.length && !state.body, `${name} ${where}: ${JSON.stringify(state)}`);
    };
    try {
        const alex = await open('fixture');
        await sudoku(alex);
        const own = await digits(alex);
        await alex.locator('#sd-together-open').focus();
        await alex.keyboard.press('Enter');
        const sheet = alex.locator('dialog[open]');
        await sheet.waitFor();
        await alex.waitForTimeout(350);
        assert.equal(await sheet.locator('.st-choice').count(), 3, 'everyone else in the family is there');
        await fits(alex, 'window');
        await alex.locator('#st-invite').click();
        await sheet.locator('.st-status').filter({hasText: t('Choose who plays with you.')}).waitFor();
        await sheet.locator('.pc-free button').filter({hasText: t('Easy')}).click();
        await sheet.locator('.st-choice').filter({hasText: 'June'}).click();
        await alex.locator('#st-invite').filter({hasText: t('Invite {0}', 'June')}).waitFor();
        await shot(alex, '1-window');

        const june = await open('june');
        await alex.locator('#st-invite').click();
        await alex.locator('.st-bar').waitFor();
        await alex.waitForFunction(() => !document.querySelector('dialog[open]'));
        const givens = await digits(alex), solution = solve(givens), empty = [...givens].flatMap((digit, at) => digit === '0' ? [at] : []);
        assert.notEqual(givens, own, 'a new puzzle');
        await fits(alex, 'waiting for June');
        await shot(alex, '2-waiting');

        // June gets the message on Home, and lands on the board.
        await june.locator('#sudoku-invite').waitFor({timeout: 9000});
        await june.waitForTimeout(400);
        await fits(june, 'invitation');
        await shot(june, '3-invitation');
        await june.locator('#sudoku-invite-play').click();
        await june.locator('.st-bar').waitFor();
        assert.equal(await digits(june), givens, 'both see one puzzle');
        await alex.waitForFunction(() => document.querySelectorAll('.st-person[data-away]').length === 0);

        // A number stands at once and reaches the other person, in the colour of a game alone (owner, 1 Jan 2027).
        const [a, b, c, d, e, f] = empty;
        await write(alex, a, solution[a]);
        await write(june, b, solution[b]);
        await shows(june, a, solution[a]); await shows(alex, b, solution[b]);
        // Squares away from both selections, so only the writer could make a difference.
        const calm = async page => { await cell(page, empty.at(-1)).click(); await page.waitForTimeout(400); return page.evaluate(([a, b]) => [a, b].map(at => { const node = document.querySelector(`.sd-cell[data-cell="${at}"]`); return {ink: getComputedStyle(node.querySelector('.sd-digit')).color, by: node.style.getPropertyValue('--by'), tinted: node.matches('.st-by, .st-there')}; }), [a, b]); };
        for (const page of [alex, june]) { const [mine, theirs] = await calm(page); assert.deepEqual(mine, theirs, 'every number looks the same, whoever wrote it'); assert.deepEqual([mine.by, mine.tinted], ['', false]); }
        await cell(june, b).click();
        await alex.locator(`.sd-cell[data-cell="${b}"] .st-visitor`).waitFor();
        assert.match(await cell(alex, b).getAttribute('aria-label'), /June/);

        // Undo takes back the own number only, and gives back what was there.
        await write(alex, b, solution[b] % 9 + 1);
        await shows(june, b, solution[b] % 9 + 1);
        const tool = (page, at) => page.locator('.sd-tool').nth(at);
        await tool(alex, 0).click();
        await shows(june, b, solution[b]);

        // Quick numbers one after the other all arrive, and the checkpoint takes back only this person's.
        await alex.getByRole('button', {name: new RegExp(t('Checkpoint'))}).first().click();
        await write(alex, c, solution[c]); await write(alex, d, solution[d]);
        await write(june, e, solution[e]);
        await shows(june, d, solution[d]); await shows(alex, e, solution[e]);
        await alex.locator('.sd-back').click();
        await shows(june, c, 0); await shows(june, d, 0);
        assert.equal((await digits(june))[e], String(solution[e]), 'the other number stays');

        // Without a connection the numbers wait, and are sent when it is back.
        await post('/fixture/together/cut/true');
        await write(alex, c, solution[c]);
        await alex.waitForFunction(text => document.querySelector('.sd-status').textContent.includes(text), t('No connection. Your numbers are sent when it is back.'), {timeout: 9000});
        await post('/fixture/together/cut/false');
        await shows(june, c, solution[c]);
        await alex.waitForFunction(text => !document.querySelector('.sd-status').textContent.includes(text), t('No connection. Your numbers are sent when it is back.'));

        // Half the board, then June opens the app again and is back on it.
        const rest = empty.filter(at => ![a, b, c, e].includes(at)), last = rest.pop();
        const fill = (page, cells) => page.evaluate(async ([cells, solved]) => {
            for (const at of cells) {
                document.querySelector(`.sd-cell[data-cell="${at}"]`).click();
                document.querySelectorAll('.sd-key')[solved[at] - 1].click();
                await new Promise(done => setTimeout(done, 25));
            }
        }, [cells, solution]);
        const half = rest.splice(0, Math.floor(rest.length / 2));
        await Promise.all([fill(alex, half.filter((_, at) => at % 5 < 3)), fill(june, half.filter((_, at) => at % 5 >= 3))]);
        await alex.waitForFunction(count => document.querySelectorAll('.sd-digit').length === count, 81 - rest.length - 1);
        await june.waitForFunction(count => document.querySelectorAll('.sd-digit').length === count, 81 - rest.length - 1);
        await cell(alex, rest[1]).click(); await cell(june, rest[3]).click();
        await alex.locator(`.sd-cell[data-cell="${rest[3]}"] .st-visitor`).waitFor();
        await alex.waitForTimeout(300);
        await fits(alex, 'playing');
        await shot(alex, '4-playing');
        await june.close();
        const back = await open('june');
        await sudoku(back);
        await back.locator('.st-bar').waitFor();
        assert.equal(await digits(back), await digits(alex), 'the board waits');

        await fill(alex, rest);
        await back.waitForFunction(() => document.querySelectorAll('.sd-digit').length === 80);
        await write(back, last, solution[last]);
        await Promise.all([alex, back].map(page => page.locator('#st-again').waitFor()));
        await alex.waitForTimeout(500);
        await shot(alex, '5-jump');
        await alex.waitForTimeout(1500);
        await fits(alex, 'solved'); await fits(back, 'solved');
        await shot(alex, '6-solved');
        const score = page => page.locator('.st-score strong').allTextContents();
        assert.deepEqual(await score(alex), await score(back));
        assert.equal((await score(alex)).reduce((sum, text) => sum + Number(text), 0), empty.length, 'every number has a writer');
        assert.equal(await alex.locator('.sd-result-time').textContent(), await back.locator('.sd-result-time').textContent());

        // Another one with the same people; Escape brings the focus back to the button.
        await alex.locator('#st-again').focus();
        await alex.keyboard.press('Enter');
        await alex.locator('dialog[open]').waitFor();
        await alex.locator('#st-invite').filter({hasText: t('Invite {0}', 'June')}).waitFor();
        await alex.keyboard.press('Escape');
        await alex.waitForFunction(() => !document.querySelector('dialog[open]'));
        assert.ok(await alex.evaluate(() => document.activeElement !== document.body), 'the focus stays');

        // Four on one board, then a puzzle of one's own; the shared one waits in the window and can be removed.
        await alex.locator('#st-again').click();
        await alex.locator('dialog[open]').waitFor();
        for (const who of ['Kit', 'Grandma']) await alex.locator('dialog[open] .st-choice').filter({hasText: who}).click();
        await alex.locator('#st-invite').click();
        await alex.waitForFunction(() => document.querySelectorAll('.st-bar .st-person').length === 4 && !document.querySelector('dialog[open]'));
        await alex.waitForTimeout(300);
        await fits(alex, 'four people');
        await shot(alex, '7-four');
        await alex.locator('#sd-new-open').click();
        await alex.locator('dialog[open] .pc-free button').first().click();
        await alex.waitForFunction(() => !document.querySelector('dialog[open]') && !document.querySelector('.st-bar'));
        await alex.locator('#sd-together-open').click();
        await alex.locator('dialog[open] .st-board').first().waitFor();
        await alex.waitForTimeout(350);
        await fits(alex, 'window with a board');
        await shot(alex, '8-waiting-board');
        const count = await alex.locator('.st-board').count();
        await alex.locator('.st-board .sd-icon').first().click();
        await alex.waitForFunction(before => document.querySelectorAll('.st-board').length === before - 1, count);
        await alex.waitForTimeout(100);
        assert.ok(await alex.evaluate(() => document.querySelector('dialog[open]').contains(document.activeElement)), 'the focus stays in the window');
        assert.deepEqual(errors, []);
        console.log('PASS', name);
    } catch (error) {
        for (const context of browser.contexts()) for (const [at, page] of context.pages().entries()) if (process.env.SHOTS) await page.screenshot({path: path.join(process.env.SHOTS, `${name}-failed-${browser.contexts().indexOf(context)}-${at}.png`)}).catch(() => {});
        throw error;
    } finally { await browser.close(); }
}

(async () => {
    const port = await new Promise(done => { const probe = net.createServer().listen(0, '127.0.0.1', () => { const {port} = probe.address(); probe.close(() => done(port)); }); });
    const server = spawn('python', [path.join(__dirname, 'support/sudoku_together_server.py'), String(port)], {windowsHide: true, stdio: 'ignore'});
    process.env.SUDOKU_TOGETHER_SERVER = `http://127.0.0.1:${port}`;
    try {
        for (let tries = 0; !await fetch(process.env.SUDOKU_TOGETHER_SERVER, {signal: AbortSignal.timeout(500)}).then(() => true, () => false); tries++) {
            assert.ok(tries < 50, 'the Sudoku together server did not start');
            await new Promise(done => setTimeout(done, 200));
        }
        await runWithFixture(async () => {
            for (const [name, profile] of Object.entries(profiles)) if (!process.env.PROFILE || process.env.PROFILE === name) await check(name, profile);
        });
    } finally { server.kill(); }
})().catch(error => { console.error(error); process.exitCode = 1; });
