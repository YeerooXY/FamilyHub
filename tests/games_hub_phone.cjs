'use strict';
// Games screen: every game tile sits fully above the phone's bottom row (owner, 19 Dec 2026: Shapes was cut off), and the screen
// does not scroll at all (owner, 21 Dec 2026: Wordle large, the other games as rows whose names start on one line, each picture
// a small copy of its game).
const assert = require('node:assert/strict');
const path = require('node:path');
const root = path.resolve(__dirname, '..');
const {chromium, webkit, devices} = require(require.resolve('playwright', {paths: [root, path.resolve(root, '../agent-dock')]}));
const {origin, runWithFixture, fixturePage} = require('./music_popup_unification.cjs');
const capture = process.env.GAMESHUB_CAPTURE;
const profiles = [
    ['android-chromium', chromium, {...devices['Pixel 7'], viewport: {width: 412, height: 760}}],
    ['iphone-webkit', webkit, {...devices['iPhone 13'], viewport: {width: 390, height: 664}}],
    ['windows-chromium', chromium, {viewport: {width: 1280, height: 800}}],
    ['mac-webkit', webkit, {viewport: {width: 1280, height: 800}}],
    ['windows-720', chromium, {viewport: {width: 1280, height: 720}}],
    ['phone-landscape', chromium, {viewport: {width: 844, height: 390}, isMobile: true, hasTouch: true}],
];

async function check(name, engine, options) {
    const browser = await engine.launch();
    try {
        const page = await fixturePage(browser, {...options, colorScheme: 'dark'});
        await page.goto(origin);
        await page.getByRole('button', {name: /^Games\b/}).click();
        await page.locator('#game-topple').waitFor();
        await page.waitForTimeout(600);
        const result = await page.evaluate(() => {
            const main = document.querySelector('.workspace > main');
            const mainScroll = main.scrollHeight - main.clientHeight;
            const names = [...document.querySelectorAll('.games-grid > .hub-card:not(:first-child) .hub-label')].map(label => Math.round(label.getBoundingClientRect().left));
            const pictures = [...document.querySelectorAll('.games-grid .ga')].map(art => {
                const box = art.getBoundingClientRect(), card = art.closest('.hub-card').getBoundingClientRect();
                return box.left >= card.left - 1 && box.right <= card.right + 1 && box.top >= card.top - 1 && box.bottom <= card.bottom + 1 && box.width > 20;
            });
            const sudokuDigits = document.querySelectorAll('#game-sudoku .ga-sudoku-board i').length;
            main.scrollTop = main.scrollHeight;
            document.scrollingElement.scrollTop = document.scrollingElement.scrollHeight;
            const card = document.querySelector('#game-topple').getBoundingClientRect();
            const row = document.querySelector('.sidebar');
            const rowTop = row && getComputedStyle(row).display !== 'none' ? row.getBoundingClientRect().top : innerHeight;
            const hit = document.elementFromPoint(card.left + 20, card.bottom - 4);
            return {mainScroll, names, pictures, sudokuDigits, cardBottom: card.bottom, rowTop: Math.min(rowTop, innerHeight), onTop: !!hit?.closest('#game-topple'),
                pageScroll: document.scrollingElement.scrollHeight - document.scrollingElement.clientHeight};
        });
        if (capture) await page.screenshot({path: path.join(capture, `${name}-games-bottom.png`)});
        assert.ok(result.cardBottom <= result.rowTop + 0.5, `${name}: Topple ends at ${result.cardBottom}, bottom row starts at ${result.rowTop}`);
        assert.ok(result.onTop, `${name}: the bottom of the Topple tile is covered`);
        assert.ok(result.pageScroll <= 1, `${name}: the page itself scrolls ${result.pageScroll}px`);
        assert.ok(result.mainScroll <= 1, `${name}: the Games screen scrolls ${result.mainScroll}px`);
        assert.equal(new Set(result.names).size, 1, `${name}: the row names start at ${result.names.join(', ')}`);
        assert.deepEqual(result.pictures, [true, true, true, true, true], `${name}: a game picture is missing or spills out of its card`);
        assert.equal(result.sudokuDigits, 81, `${name}: the Sudoku picture is a 9 by 9 board`);
        console.log(`${name}: ok`);
    } finally { await browser.close(); }
}

runWithFixture(async () => { for (const profile of profiles) await check(...profile); }).catch(error => { console.error(error); process.exitCode = 1; });
