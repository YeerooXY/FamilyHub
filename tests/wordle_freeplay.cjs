// After the daily word is finished, "Play a random word" plays a new word on the same board: no extra window or keyboard.
const assert = require('node:assert/strict');
const path = require('node:path');
const root = path.resolve(__dirname, '..');
const {chromium, webkit, devices} = require(require.resolve('playwright', {paths: [root, path.resolve(root, '../agent-dock')]}));
const {origin, runWithFixture, fixturePage} = require('./music_popup_unification.cjs');
const capture = process.env.WORDLE_CAPTURE;

async function check(name, engine, options) {
    const browser = await engine.launch();
    try {
        const page = await fixturePage(browser, {...options, colorScheme: process.env.SCHEME || 'dark', reducedMotion: 'reduce'});
        const requests = [];
        page.on('request', request => { if (request.url().includes('/api/wordle/')) requests.push(request.method() + ' ' + new URL(request.url()).pathname); });
        await page.request.post(origin + '/fixture/startup/wordle-recap');
        await page.request.post(origin + '/fixture/wordle-reset/86400');
        await page.request.post(origin + '/fixture/wordle-member/-1/false');
        await page.goto(origin);
        await page.getByRole('button', {name: /^Games\b/}).click();
        await page.getByRole('button', {name: /^Daily Wordle\b/}).click();
        await page.getByRole('button', {name: 'Submit guess', exact: true}).waitFor();
        const panel = page.locator('.daily-wordle');
        const opener = panel.getByRole('button', {name: 'Play a random word'});
        await opener.waitFor({timeout: 15000});
        // The day's recap and results open on their own; close whatever is open.
        for (let i = 0; i < 6; i++) {
            await page.waitForTimeout(1500);
            if (!await page.locator('dialog[open]').count()) break;
            await page.keyboard.press('Escape');
        }
        if (capture) await page.screenshot({path: path.join(capture, name + '-finished.png')});
        const filled = () => panel.locator('.dw-play-area .dw-tile span:not(:empty)').count();
        assert.equal(await filled(), 5, name + ' the daily word is on the board');
        const own = panel.locator('.dw-family-card[title*="(you)"] .dw-mini');
        const dailyOwn = await own.innerHTML();
        assert.match(dailyOwn, /correct/);
        await opener.click();
        await page.waitForFunction(() => document.querySelectorAll('.dw-play-area .dw-tile span:not(:empty)').length === 0);
        assert.equal(await page.locator('dialog[open]').count(), 0, name + ' no extra window');
        assert.equal(await panel.getByRole('group', {name: 'On-screen keyboard'}).count(), 1, name + ' one keyboard');
        assert.equal(await opener.count(), 0, name + ' the button waits until the word is finished');
        await page.waitForFunction(() => document.querySelector('.daily-wordle')?.dataset.playing === 'true');
        const before = requests.length;
        await page.keyboard.type('zzzzz');
        await page.keyboard.press('Enter');
        await panel.locator('.dw-toast', {hasText: 'Not in word list'}).waitFor();
        await panel.locator('.dw-toast').waitFor({state: 'detached', timeout: 4000});
        for (let i = 0; i < 5; i++) await page.keyboard.press('Backspace');
        // Two guesses: a first one that leaves words, then the winning one. GEESE against CRATE turns the E key twice:
        // grey with the second tile, then green with the last (owner, 13 Dec 2026).
        await page.keyboard.type('geese');
        await page.keyboard.press('Enter');
        const keyboard = panel.getByRole('group', {name: 'On-screen keyboard'});
        const keyE = keyboard.getByRole('button', {name: /^E\b/});
        await page.waitForFunction(() => [...document.querySelectorAll('.dw-key')].some(key => key.textContent.trim() === 'E' && key.classList.contains('dw-turn-twice')));
        const turns = await keyboard.locator('.dw-key.dw-turn').evaluateAll(keys => Object.fromEntries(keys.map(key => [key.textContent.trim(), key.getAttribute('style')])));
        assert.deepEqual(Object.keys(turns).sort(), ['E', 'G', 'S'], name + ' only the guessed letters turn: ' + Object.keys(turns));
        assert.match(turns.E, /--dw-key-from:var\(--dw-key-none\);--dw-key-at:300ms;--dw-key-mid:var\(--dw-key-absent\);--dw-key-again:1200ms/);
        assert.match(turns.G, /--dw-key-at:0ms/);
        assert.match(await keyE.getAttribute('aria-label'), /^E$/, name + ' the key does not announce its colour before the tile turns');
        await page.waitForFunction(() => !document.querySelector('.dw-key.dw-turn'), null, {timeout: 4000});
        assert.match(await keyE.getAttribute('class'), /\bcorrect\b/);
        await page.waitForTimeout(300);
        await page.keyboard.type('crate');
        await page.keyboard.press('Enter');
        await page.waitForFunction(() => document.querySelector('.daily-wordle')?.dataset.playing === 'false');
        const badge = panel.locator('.dw-board .dw-row-grade');
        assert.equal(await badge.count(), 2, name + ' a badge sits beside each guess');
        // A word solved just now keeps the board wide until the last row has flipped; only a board opened finished narrows at once.
        assert.equal(await panel.locator('.dw-board.dw-graded-now').count(), 0, name + ' a word just solved waits before making room');
        assert.equal(await opener.count(), 0, name + ' the button waits for the badges to settle');
        // The meaning opens by itself once the counts have settled.
        const meaning = page.locator('dialog.dw-explanation-dialog[open]');
        await meaning.getByText('A sturdy box for transporting goods.').waitFor({timeout: 15000});
        assert.equal(await opener.count(), 1, name + ' the button appears with the meaning');
        const left = await badge.locator('.dw-left').evaluateAll(nodes => nodes.map(node => Number(getComputedStyle(node).getPropertyValue('--dw-left'))));
        assert.ok(left[0] > 0 && left[1] === 0, name + ' the counts keep their final numbers: ' + left);
        await page.keyboard.press('Escape');
        await meaning.waitFor({state: 'detached'});
        assert.equal(await own.innerHTML(), dailyOwn, name + ' your family board keeps the daily result');
        assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true, name + ' fits the viewport');
        if (capture) await page.screenshot({path: path.join(capture, name + '-freeplay-won.png')});
        // Another word starts again on the same board.
        await opener.waitFor();
        await opener.click();
        await page.waitForFunction(() => document.querySelector('.daily-wordle')?.dataset.playing === 'true');
        assert.equal(await filled(), 0, name + ' fresh board');
        // The new board slides in; with reduced motion no copy of the old board is drawn, and the class leaves after the slide.
        assert.equal(await panel.locator('.dw-board-leaving').count(), 0, name + ' no sliding copy with reduced motion');
        await page.waitForFunction(() => !document.querySelector('.dw-board.dw-board-new'), null, {timeout: 3000});
        // The button leaves with the old word; focus moves to the Wordle area, so typing goes straight to the new board.
        await page.waitForFunction(() => document.activeElement !== document.body && document.querySelector('.daily-wordle')?.contains(document.activeElement), null, {timeout: 3000});
        console.log(name + ': random word passed');
    } finally { await browser.close(); }
}

runWithFixture(async () => {
    await check('windows-chromium', chromium, {viewport: {width: 1280, height: 900}});
    await check('android-chromium', chromium, {...devices['Pixel 7']});
    await check('iphone-webkit', webkit, {...devices['iPhone 13']});
}).catch(error => { console.error(error); process.exitCode = 1; });
