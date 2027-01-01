'use strict';
// Games screen: every game tile sits fully above the phone's bottom row (owner, 19 Dec 2026: Shapes was cut off), and the screen
// does not scroll at all. Every game has the same size, in rows like in Movies (owner, 1 Jan 2027), and each picture is a small
// copy of its game. The action games open in a frame, in the app's language, take the keys and give way to the Back arrow.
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
            const sizes = [...document.querySelectorAll('.games-picture')].map(picture => [picture.offsetWidth, picture.offsetHeight].join(' x '));
            const names = [...document.querySelectorAll('.games-name')].filter(name => name.offsetHeight > 1.5 * parseFloat(getComputedStyle(name).fontSize)).map(name => name.textContent);
            const pictures = [...document.querySelectorAll('.games-picture > *')].map(art => {
                const box = art.getBoundingClientRect(), card = art.parentElement.getBoundingClientRect();
                return box.left >= card.left - 1 && box.right <= card.right + 1 && box.top >= card.top - 1 && box.bottom <= card.bottom + 1 && box.width > 20;
            });
            const sudokuDigits = document.querySelectorAll('#game-sudoku .ga-sudoku-board i').length;
            main.scrollTop = main.scrollHeight;
            document.scrollingElement.scrollTop = document.scrollingElement.scrollHeight;
            const card = document.querySelector('#game-bricks-away').getBoundingClientRect();
            const row = document.querySelector('.sidebar');
            const rowTop = row && getComputedStyle(row).display !== 'none' ? row.getBoundingClientRect().top : innerHeight;
            const hit = document.elementFromPoint(card.left + 20, card.bottom - 4);
            return {mainScroll, sizes, names, pictures, sudokuDigits, cardBottom: card.bottom, rowTop: Math.min(rowTop, innerHeight), onTop: !!hit?.closest('#game-bricks-away'),
                pageScroll: document.scrollingElement.scrollHeight - document.scrollingElement.clientHeight};
        });
        if (capture) await page.screenshot({path: path.join(capture, `${name}-games-bottom.png`)});
        assert.ok(result.cardBottom <= result.rowTop + 0.5, `${name}: the last game ends at ${result.cardBottom}, bottom row starts at ${result.rowTop}`);
        assert.ok(result.onTop, `${name}: the bottom of the last card is covered`);
        assert.ok(result.pageScroll <= 1, `${name}: the page itself scrolls ${result.pageScroll}px`);
        assert.ok(result.mainScroll <= 1, `${name}: the Games screen scrolls ${result.mainScroll}px`);
        assert.equal(result.sizes.length, 7, `${name}: seven games`);
        assert.equal(new Set(result.sizes).size, 1, `${name}: the cards differ in size: ${result.sizes.join(', ')}`);
        assert.deepEqual(result.names, [], `${name}: these names take two lines`);
        assert.ok(result.pictures.every(Boolean), `${name}: a game picture is missing or spills out of its card`);
        assert.equal(result.sudokuDigits, 81, `${name}: the Sudoku picture is a 9 by 9 board`);
        await page.locator('#game-topple').focus();
        await page.keyboard.press('ArrowDown');
        await page.waitForFunction(() => /^game-(three-heroes|bricks-away)$/.test(document.activeElement.id));
        for (const [id, language] of [['three-heroes', 'en'], ['bricks-away', 'en']]) await play(page, name, id, language);
        console.log(`${name}: ok`);
    } finally { await browser.close(); }
}

async function play(page, name, id, language) {
    await page.locator('#game-' + id).press('Enter');
    const game = page.frameLocator(`#${id}-frame`);
    await game.locator('dialog[open]').waitFor();
    await page.waitForFunction(frame => document.activeElement?.id === frame, id + '-frame');
    const frame = page.frames().find(one => one.url().includes('/arcade/'));
    const state = await frame.evaluate(() => ({language: document.documentElement.lang, focus: document.activeElement !== document.body,
        switches: [...document.querySelectorAll('[data-sound], [data-language], #sound, #language, #friend, #other')].filter(one => one.offsetWidth).length,
        side: document.documentElement.scrollWidth - document.documentElement.clientWidth, covers: innerWidth >= parent.innerWidth - 1}));
    assert.deepEqual(state, {language, focus: true, switches: 0, side: 0, covers: true}, `${name}: ${id}`);
    if (capture) await page.screenshot({path: path.join(capture, `${name}-${id}.png`)});
    if (id === 'three-heroes') await game.getByRole('button', {name: 'Start', exact: true}).click();
    else await game.locator('#levels .tile').first().click();
    await game.locator('dialog[open]').waitFor({state: 'detached'});
    // The app's arrow does not lie on a control of the game.
    const arrow = page.locator('#header-back'), box = await arrow.boundingBox();
    if (await page.evaluate(() => getComputedStyle(document.querySelector('#header-back')).position) === 'fixed') {
        const under = await frame.evaluate(({x, y, right, bottom}) => [...document.querySelectorAll('button, #level')].filter(one => {
            const at = one.getBoundingClientRect(), top = parent.document.querySelector('.arcade iframe').getBoundingClientRect().top;
            return at.width && at.left < right && at.right > x && at.top + top < bottom && at.bottom + top > y && !one.closest('dialog');
        }).map(one => one.id || one.textContent), {x: box.x, y: box.y, right: box.x + box.width - 6, bottom: box.y + box.height});
        assert.deepEqual(under, [], `${name}: ${id} has controls under the arrow`);
    }
    if (capture) await page.screenshot({path: path.join(capture, `${name}-${id}-play.png`)});
    await arrow.click();
    await page.locator('#game-' + id).waitFor();
}

runWithFixture(async () => { for (const profile of profiles.filter(([name]) => !process.env.GAMESHUB_ONLY || process.env.GAMESHUB_ONLY.split(',').includes(name))) await check(...profile); }).catch(error => { console.error(error); process.exitCode = 1; });
