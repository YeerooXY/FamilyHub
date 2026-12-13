// Watching (owner, 12 Dec 2026): after finishing the daily word, a board still being played fills in live,
// with a live dot on the family card and a status line in the open board.
const assert = require('node:assert/strict');
const path = require('node:path');
const root = path.resolve(__dirname, '..');
const {chromium, webkit, devices} = require(require.resolve('playwright', {paths: [root, path.resolve(root, '../agent-dock')]}));
const {origin, runWithFixture, fixturePage} = require('./music_popup_unification.cjs');
const capture = process.env.WORDLE_CAPTURE;

async function check(name, engine, options) {
    const browser = await engine.launch();
    try {
        const page = await fixturePage(browser, {...options, reducedMotion: 'reduce'});
        const errors = [];
        page.on('pageerror', error => errors.push(error.message));
        await page.request.post(origin + '/fixture/startup/wordle-watch');
        await page.request.post(origin + '/fixture/wordle-reset/86400');
        await page.request.post(origin + '/fixture/wordle-member/-1/false');
        await page.goto(origin);
        await page.locator('.startup-screen').waitFor({state: 'detached', timeout: 15000});
        await page.getByRole('button', {name: /^Games\b/}).click();
        await page.getByRole('button', {name: /^Daily Wordle\b/}).click();
        await page.getByRole('button', {name: 'Submit guess', exact: true}).waitFor();
        const panel = page.locator('.daily-wordle');
        const june = panel.locator('#dw-board-june');
        assert.equal(await june.count(), 0, name + ' June stays hidden while Alex is playing');
        const keys = panel.getByRole('group', {name: 'On-screen keyboard'});
        for (const letter of 'CRATE') await keys.getByRole('button', {name: letter, exact: true}).click();
        await panel.getByRole('group', {name: /C, R, A, T, E/}).waitFor();
        await panel.getByRole('button', {name: 'Submit guess', exact: true}).click();

        await june.waitFor();
        // The board refreshes every few seconds, so the first look may already be a later guess.
        const label = await june.getAttribute('aria-label');
        assert.match(label, /^June is playing, [123] of 6 guesses/);
        assert.equal(await june.getAttribute('data-live'), 'now');
        // On the small card the typed letters of her next guess are filled tiles; the open board shows the letters.
        assert.equal(await june.locator('.dw-mini i.dw-draft').count(), 2);
        assert.equal(await june.locator('.dw-mini').textContent(), '');
        // Finishing opens your own board first; close it to reach the family cards.
        const own = page.locator('dialog.dw-member-dialog[open]');
        await own.waitFor();
        await own.getByRole('button', {name: 'Close family board'}).click();
        await own.waitFor({state: 'detached'}).catch(() => {});
        await page.waitForFunction(() => !document.querySelector('dialog.dw-member-dialog[open]'));
        // Free play (owner, 13 Dec 2026): a random word on your own board keeps the daily boards you watch, letters included.
        const freePlay = panel.getByRole('button', {name: 'Play a random word'});
        await freePlay.waitFor({timeout: 15000});
        await freePlay.click();
        await page.waitForFunction(() => document.querySelector('.daily-wordle')?.dataset.playing === 'true');
        await june.click();
        const dialog = page.getByRole('dialog', {name: 'June'});
        await dialog.waitFor();
        await dialog.getByText(/^Playing now, guess [23] of 6$/).waitFor();
        // The open board keeps filling in while it is watched.
        await dialog.getByText('Playing now, guess 4 of 6', {exact: true}).waitFor({timeout: 15000});
        assert.match(await dialog.textContent(), /BRACE|brace/i);
        // Live letters (owner, 13 Dec 2026): the guess she is typing shows letter by letter under her rows.
        const typing = dialog.getByRole('img', {name: 'Typing: C, R'});
        await typing.waitFor();
        assert.equal((await typing.locator('.dw-typed').allTextContents()).join(''), 'CR');
        assert.equal(await typing.locator('.dw-caret').count(), 1);
        assert.match(await june.getAttribute('aria-label'), /^June is playing, 3 of 6 guesses/);
        assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true, name + ' fits the viewport');
        if (capture) await page.screenshot({path: path.join(capture, name + '-watch-dialog.png')});
        await dialog.getByRole('button', {name: 'Close family board'}).click();
        await dialog.waitFor({state: 'hidden'});
        // Safari does not focus the card on click; closing still returns focus to it.
        await page.waitForFunction(() => document.activeElement?.id === 'dw-board-june');
        if (capture) await page.screenshot({path: path.join(capture, name + '-watch-rail.png')});
        assert.deepEqual(errors, []);
        console.log(name + ': watching passed');
    } finally {
        await browser.close();
        await fetch(origin + '/fixture/startup/default', {method: 'POST'});
    }
}

runWithFixture(async () => {
    for (const [name, engine, profile] of [
        ['windows-chromium', chromium, {viewport: {width: 1280, height: 900}}],
        ['mac-webkit', webkit, {...devices['Desktop Safari'], viewport: {width: 1100, height: 760}}],
        ['android-chromium', chromium, {...devices['Pixel 7'], viewport: {width: 412, height: 760}}],
        ['iphone-webkit', webkit, {...devices['iPhone 13'], viewport: {width: 390, height: 760}}]
    ]) await check(name, engine, profile);
}).catch(error => { console.error(error); process.exitCode = 1; });
