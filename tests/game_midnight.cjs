// The day changes while a game is open: a daily board with a move in it stays, also after the app restarts, and gives way one
// day later; an untouched board moves on; Wordle keeps a half guessed word and then offers today's.
const assert = require('node:assert/strict');
const path = require('node:path');
const root = path.resolve(__dirname, '..');
const {chromium, webkit, devices} = require(require.resolve('playwright', {paths: [root, path.resolve(root, '../agent-dock')]}));
const {origin, runWithFixture, fixturePage} = require('./music_popup_unification.cjs');
const capture = process.env.MIDNIGHT_CAPTURE;

const profiles = [
    ['windows-chromium', chromium, {viewport: {width: 1280, height: 800}}],
    ['mac-webkit', webkit, {viewport: {width: 1280, height: 800}, deviceScaleFactor: 2}],
    ['android-chromium', chromium, devices['Pixel 7']],
    ['iphone-webkit', webkit, devices['iPhone 13']],
];

const games = {
    sudoku: {
        state: page => page.locator('.sd-grid').first().locator('.sd-cell').evaluateAll(cells => cells.map(cell => cell.getAttribute('aria-label')).join('|')),
        move: async page => {
            await page.locator('.sd-cell[aria-label$="empty"]').first().click();
            await page.keyboard.press('5');
        },
    },
    shapes: {
        state: page => page.locator('.sh-cell').evaluateAll(cells => cells.map(cell => cell.getAttribute('aria-label')).join('|')),
        move: async page => { await page.locator('#sh-hint').click(); await page.locator('.sh-hint').first().click(); },
    },
    topple: {
        state: page => page.locator('.tp-board').evaluate(board => board.dataset.at + ' ' + board.getAttribute('aria-label')),
        move: async page => {
            await page.locator('.tp-board').focus();
            const at = () => page.locator('.tp-board').getAttribute('data-at'), before = await at();
            for (const key of ['ArrowRight', 'ArrowDown', 'ArrowLeft', 'ArrowUp']) {
                await page.keyboard.press(key);
                await page.waitForTimeout(1200);
                if (await at() !== before) return;
            }
            assert.fail('the block did not move');
        },
    },
    'word-families': {
        state: page => page.locator('.wf-tile').evaluateAll(tiles => tiles.map(tile => tile.textContent.trim()).sort().join('|')),
        move: async page => {
            for (const index of [0, 5, 10, 15]) await page.locator('.wf-tile').nth(index).click();
            await page.getByRole('button', {name: 'Check', exact: true}).click();
            await page.waitForTimeout(1500);
        },
    },
};

async function check(name, engine, options) {
    const browser = await engine.launch();
    try {
        const page = await fixturePage(browser, {...options, colorScheme: 'dark', reducedMotion: 'reduce'});
        const errors = [];
        page.on('pageerror', error => errors.push(error.message));
        const post = async url => assert.ok((await page.request.post(origin + url)).ok(), url);
        const time = when => post('/fixture/word-families/time?utc=' + encodeURIComponent(when));
        const back = () => page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
        const chip = text => page.locator('.sd-chip').first().getByText(text).waitFor({timeout: 8000}).catch(() => assert.fail(`${name}: "${text}" is not shown`));
        const shot = async label => { if (capture) await page.screenshot({path: path.join(capture, `${name}-${label}.png`), scale: 'css'}); };
        await post('/fixture/startup/default');
        const open = async game => {
            await page.goto(origin);
            await page.getByRole('button', {name: /^Games\b/}).click();
            await page.locator('#game-' + game).click();
            await page.waitForTimeout(900);
        };
        for (const [game, {state, move}] of Object.entries(games)) {
            if (process.env.GAME && process.env.GAME !== game) continue;
            await page.goto('about:blank');
            await page.waitForTimeout(600);
            for (const prefix of ['sudoku-', 'shapes-', 'topple-', 'wordfamilies-']) await post('/fixture/preferences/forget/' + prefix);
            await time('2026-12-24T22:50:00Z');
            await open(game);
            await chip("Today's puzzle");
            // Nobody has touched this board, so it moves on.
            const untouched = await state(page);
            await time('2026-12-25T23:10:00Z');
            await back();
            await page.waitForTimeout(700);
            assert.ok(await state(page) !== untouched, `${name} ${game}: an untouched board moves on`);
            await chip("Today's puzzle");
            await move(page);
            await page.waitForTimeout(400);
            const played = await state(page);
            await time('2026-12-26T23:10:00Z');
            await back();
            await chip('Sat 26 Dec');
            assert.ok(await state(page) === played, `${name} ${game}: the board in progress stays`);
            await shot(game);
            await open(game);
            await chip('Sat 26 Dec');
            assert.ok(await state(page) === played, `${name} ${game}: it is still there after a restart`);
            await page.goto('about:blank');
            await page.waitForTimeout(600);
            await time('2026-12-29T10:00:00Z');
            await open(game);
            await chip("Today's puzzle");
        }

        // Wordle.
        const panel = page.locator('.daily-wordle');
        const type = async word => {
            await panel.focus();
            await page.keyboard.type(word);
            await panel.getByRole('group', {name: new RegExp(word.toUpperCase().split('').join(', '))}).waitFor();
            await page.keyboard.press('Enter');
            await page.waitForTimeout(700);
        };
        const letters = async row => (await panel.locator('.dw-row').nth(row).locator('.dw-tile span').allTextContents()).join('');
        const day = () => panel.locator('.dw-context span').first().textContent();
        // The server scores the first round; in the second the device scores and the server saves four seconds later.
        for (const scenario of ['default', 'wordle-delayed']) {
            await page.goto('about:blank');
            await post('/fixture/wordle-reset/86400');
            await post('/fixture/preferences/forget/wordle');
            await post('/fixture/startup/' + scenario);
            await open('wordle');
            await page.waitForFunction(() => document.querySelector('.daily-wordle')?.dataset.playing === 'true');
            const before = await day();
            await type('eerie');
            await page.keyboard.type('cr');
            await post('/fixture/wordle-reset/1');
            await page.waitForTimeout(1800);
            await back();
            await page.waitForTimeout(900);
            assert.equal(await letters(0), 'EERIE', name + ': the half guessed word stays');
            assert.equal(await letters(1), 'CR', name + ': the typed letters stay');
            // The fixture's server forgets its guesses on a reload; the device sends the one that was still waiting.
            if (scenario === 'wordle-delayed') {
                await open('wordle');
                await panel.getByRole('group', {name: /^Guess 1: E,/}).waitFor({timeout: 15000}).catch(() => assert.fail(name + ': the waiting guess is back after a restart'));
            } else for (let at = 0; at < 2; at++) await page.keyboard.press('Backspace');
            assert.equal(await day(), before);
            await type('crate');
            await panel.locator('#dw-today-play').waitFor({timeout: 15000});
            if (scenario === 'wordle-delayed') await page.waitForTimeout(4000);
            await page.keyboard.press('Escape');
            await page.waitForTimeout(600);
            await page.keyboard.press('Escape');
            await page.waitForTimeout(400);
            await shot('wordle-finished');
            await panel.locator('#dw-today-play').click();
            await page.waitForFunction(() => document.querySelector('.daily-wordle')?.dataset.playing === 'true');
            assert.equal(await letters(0), '', name + ": today's word opens");
            assert.notEqual(await day(), before);
            assert.ok(await page.evaluate(() => document.querySelector('.daily-wordle').contains(document.activeElement)), name + ': focus stays in the game');
        }
        await post('/fixture/startup/default');
        assert.deepEqual(errors, [], name + ': page errors');
        console.log(name + ': midnight passed');
    } finally { await browser.close(); }
}

runWithFixture(async () => { for (const profile of profiles) if (!process.env.PROFILE || profile[0].startsWith(process.env.PROFILE)) await check(...profile); });
