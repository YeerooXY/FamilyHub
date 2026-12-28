// Your words (17 Dec 2026): a guess never typed before shows a New word pill, and the collection opens from the header,
// on the four default browser profiles. WORDLE_CAPTURE=<folder> saves screenshots.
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
        await page.waitForTimeout(800); // the collection loads after the puzzle
        const keys = panel.getByRole('group', {name: 'On-screen keyboard'});
        const play = async word => {
            // A letter's key says its mark once the last word is revealed ("E, right spot").
            for (const letter of word.toUpperCase()) await keys.getByRole('button', {name: new RegExp('^' + letter + '(,|$)')}).click();
            await keys.getByRole('button', {name: 'Submit guess'}).click();
        };
        const found = panel.locator('.dw-toast.is-found');

        await play('slate');
        await page.waitForTimeout(400);
        assert.equal(await found.count(), 0, name + ': a word already guessed is not new');
        await play('pride');
        await found.waitFor({timeout: 2000});
        assert.equal((await found.textContent()).trim(), 'New word');
        if (capture) await page.screenshot({path: path.join(capture, `${name}-new-word.png`)});
        // A word outside the everyday list, which the original Wordle accepts too.
        await page.waitForTimeout(2200);
        await play('slove');
        const rare = panel.locator('.dw-toast.is-rare');
        await rare.waitFor({timeout: 2000});
        assert.equal((await rare.textContent()).trim(), 'Rare word');
        await page.waitForTimeout(260);
        if (capture) await page.screenshot({path: path.join(capture, `${name}-rare-word.png`)});
        await page.waitForTimeout(500);
        const pill = await rare.boundingBox(), top = await panel.locator('.dw-row').first().boundingBox();
        assert(pill.x >= 0 && pill.x + pill.width <= page.viewportSize().width && pill.y + pill.height <= top.y + 1, `${name}: the pill keeps clear of the letters ${JSON.stringify([pill, top])}`);
        const title = await panel.locator('#daily-wordle-title').boundingBox();
        assert(pill.y >= title.y + title.height - 2 && pill.height >= 28, `${name}: the pill keeps clear of the title ${JSON.stringify([pill, title])}`);
        const header = panel.locator('.dw-header');
        assert(await header.evaluate(node => node.scrollWidth <= node.clientWidth + 1), name + ': header spills sideways');

        const open = panel.getByRole('button', {name: 'Your words'});
        await panel.locator('#dw-menu-open').click();
        await open.click();
        const dialog = page.getByRole('dialog', {name: 'Your words'});
        await dialog.locator('.dw-words-tiles').waitFor();
        const tiles = await dialog.locator('.dw-words-tiles dd').allTextContents();
        assert.deepEqual(tiles.map(text => text.replace(/\D/g, '')), ['10', '41', '16081']);
        assert.deepEqual(await dialog.locator('.dw-words-list').first().locator('li').allTextContents(),
            ['ANGLE', 'ABBEY', 'ZEBRA', 'SASSY', 'ABOUT', 'CRANE', 'ADIEU', 'GRAPE'], name + ': latest first');
        const letters = dialog.getByRole('group', {name: 'By letter'});
        assert.equal(await letters.getByRole('button', {pressed: true}).getAttribute('id'), 'dw-words-A');
        const byLetter = dialog.locator('.dw-words-list[aria-live]');
        assert.deepEqual(await byLetter.locator('li').allTextContents(), ['ABBEY', 'ABOUT', 'ADIEU', 'ANGLE']);
        await letters.getByRole('button', {name: 'S: 2 words'}).click();
        await page.waitForFunction(() => document.querySelector('.dw-words-list[aria-live]')?.textContent.includes('SLATE'));
        assert.deepEqual(await byLetter.locator('li').allTextContents(), ['SASSY', 'SLATE']);
        assert.equal(await letters.getByRole('button', {pressed: true}).getAttribute('id'), 'dw-words-S');
        const empty = letters.getByRole('button', {name: 'Q: 0 words'});
        await empty.focus();
        await page.keyboard.press('Enter');
        await page.waitForTimeout(300);
        assert.equal(await page.evaluate(() => document.activeElement?.id), 'dw-words-Q', name + ': focus stays on an empty letter');
        assert.deepEqual(await byLetter.locator('li').allTextContents(), ['SASSY', 'SLATE'], name + ': an empty letter changes nothing');
        const content = dialog.locator('.dw-dialog-content');
        assert(await content.evaluate(node => node.scrollWidth <= node.clientWidth + 1), name + ': dialog spills sideways');
        if (capture) await page.screenshot({path: path.join(capture, `${name}-your-words.png`)});
        await page.keyboard.press('Escape');
        await page.waitForFunction(() => document.activeElement?.id === 'dw-menu-open');
        assert.deepEqual(errors, [], name + ': page errors');
        console.log(name, 'ok');
    } finally {
        await browser.close();
    }
}

runWithFixture(async () => {
    if (capture) fs.mkdirSync(capture, {recursive: true});
    for (const [name, engine, options] of profiles) await check(name, engine, options);
}).catch(error => { console.error(error); process.exitCode = 1; });
