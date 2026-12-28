// Free play stats and the board width when a game ends, on the four default browser profiles.
// The board must keep its width until the winning row has flipped, so a smaller board never gives away the result.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const root = path.resolve(__dirname, '..');
const {chromium, webkit, devices} = require(require.resolve('playwright', {paths: [root, path.resolve(root, '../agent-dock')]}));
const {origin, runWithFixture, fixturePage} = require('./music_popup_unification.cjs');
const capture = process.env.WORDLE_CAPTURE;

const profiles = [
    ['windows-chromium-1280', chromium, {viewport: {width: 1280, height: 800}}],
    ['mac-webkit-1280', webkit, {viewport: {width: 1280, height: 800}, deviceScaleFactor: 2}],
    ['android-chrome-pixel7', chromium, devices['Pixel 7']],
    ['iphone-safari-13', webkit, devices['iPhone 13']],
];

async function check(name, engine, options) {
    const browser = await engine.launch();
    try {
        const page = await fixturePage(browser, {...options, colorScheme: 'light'});
        const errors = [];
        page.on('pageerror', error => errors.push(error.message));
        await page.request.post(origin + '/fixture/startup/default');
        await page.request.post(origin + '/fixture/wordle-reset/86400');
        await page.request.post(origin + '/fixture/wordle-member/-1/false');
        await page.goto(origin);
        await page.getByRole('button', {name: /^Games\b/}).click();
        await page.getByRole('button', {name: /^Daily Wordle\b/}).click();
        const panel = page.locator('.daily-wordle');
        await page.waitForFunction(() => document.querySelector('.daily-wordle')?.dataset.playing === 'true');
        const board = panel.locator('.dw-board');
        const width = () => board.evaluate(node => node.getBoundingClientRect().width);
        const stats = panel.locator('#dw-practice-stats-open');
        const freePlay = panel.locator('#dw-practice-open');
        const keys = panel.getByRole('group', {name: 'On-screen keyboard'});
        const play = async word => {
            for (const letter of word.toUpperCase()) await keys.getByRole('button', {name: letter, exact: true}).click();
            await keys.getByRole('button', {name: 'Submit guess'}).click();
        };

        const before = await width();
        // Measured against the Wordle screen, so a page scroll does not count as movement.
        const slotTop = () => freePlay.evaluate(node => node.parentElement.getBoundingClientRect().top - node.closest('.dw-shell').getBoundingClientRect().top);
        const freePlayTop = await slotTop();
        assert.equal(await stats.count(), 0, name + ': stats button waits for the end of the game');
        await play('crate');
        // While the tiles flip, the board keeps its width and the free-play slot stays where it was.
        for (const wait of [150, 900, 1800]) {
            await page.waitForTimeout(wait === 150 ? 150 : wait - (wait === 900 ? 150 : 900));
            assert(Math.abs(await width() - before) < 0.5, `${name}: board width changed ${wait} ms after the winning guess`);
        }
        assert(Math.abs(await slotTop() - freePlayTop) < 0.5, name + ': free-play slot moved');
        // After a daily win the player's own review opens by itself; close it first.
        if (await page.waitForFunction(() => document.querySelector('.dw-member-dialog')?.open, null, {timeout: 8000}).then(() => true, () => false))
            await page.keyboard.press('Escape');
        await freePlay.waitFor({state: 'visible', timeout: 15000}).catch(async error => {
            if (capture) await page.screenshot({path: path.join(capture, `${name}-failed.png`)});
            console.log(name, await panel.getAttribute('data-playing'), await panel.locator('.dw-message').textContent().catch(() => ''));
            throw error;
        });
        await stats.waitFor({state: 'attached'});

        // Empty state, then a finished random word fills the stats.
        await panel.locator('#dw-menu-open').click();
        await stats.click();
        const dialog = page.getByRole('dialog', {name: 'Free play stats'});
        await dialog.getByText(/^Finish a random word after the daily puzzle/).waitFor();
        if (capture) await page.screenshot({path: path.join(capture, `${name}-empty.png`)});
        await page.keyboard.press('Escape');
        await page.waitForFunction(() => document.activeElement?.id === 'dw-menu-open');

        await freePlay.click();
        await page.waitForFunction(() => document.querySelector('.daily-wordle')?.dataset.playing === 'true');
        await play('crate');
        await page.waitForFunction(() => document.querySelector('.dw-explanation-dialog')?.open, null, {timeout: 20000});
        await page.keyboard.press('Escape');
        await panel.locator('#dw-menu-open').click();
        await stats.click();
        await dialog.getByText('Guess distribution').waitFor();
        assert.equal(await dialog.locator('.dw-practice-tiles dd').allTextContents().then(v => v.join(',')), '14,85,5,7');
        assert.equal(await dialog.locator('.dw-practice-recent li').count(), 3);
        const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
        assert(overflow <= 0, name + ': page scrolls sideways by ' + overflow);
        if (capture) {
            await page.screenshot({path: path.join(capture, `${name}-stats.png`)});
            await page.keyboard.press('Escape');
            await page.screenshot({path: path.join(capture, `${name}-board.png`)});
        }
        assert.deepEqual(errors, []);
        console.log('ok', name, 'board', before + 'px');
    } finally {
        await browser.close();
    }
}

runWithFixture(async () => {
    if (capture) fs.mkdirSync(capture, {recursive: true});
    for (const [name, engine, options] of profiles) await check(name, engine, options);
}).catch(error => { console.error(error); process.exitCode = 1; });
