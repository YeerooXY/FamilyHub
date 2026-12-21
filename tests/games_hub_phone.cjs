'use strict';
// Games screen on phones: every game tile scrolls fully above the bottom row (owner, 19 Dec 2026: Shapes was cut off).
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
            main.scrollTop = main.scrollHeight;
            document.scrollingElement.scrollTop = document.scrollingElement.scrollHeight;
            const card = document.querySelector('#game-topple').getBoundingClientRect();
            const row = document.querySelector('.sidebar');
            const rowTop = row && getComputedStyle(row).display !== 'none' ? row.getBoundingClientRect().top : innerHeight;
            const hit = document.elementFromPoint(card.left + 20, card.bottom - 4);
            return {cardBottom: card.bottom, rowTop: Math.min(rowTop, innerHeight), onTop: !!hit?.closest('#game-topple'),
                pageScroll: document.scrollingElement.scrollHeight - document.scrollingElement.clientHeight};
        });
        if (capture) await page.screenshot({path: path.join(capture, `${name}-games-bottom.png`)});
        assert.ok(result.cardBottom <= result.rowTop + 0.5, `${name}: Topple ends at ${result.cardBottom}, bottom row starts at ${result.rowTop}`);
        assert.ok(result.onTop, `${name}: the bottom of the Topple tile is covered`);
        assert.ok(result.pageScroll <= 1, `${name}: the page itself scrolls ${result.pageScroll}px`);
        console.log(`${name}: ok`);
    } finally { await browser.close(); }
}

runWithFixture(async () => { for (const profile of profiles) await check(...profile); }).catch(error => { console.error(error); process.exitCode = 1; });
