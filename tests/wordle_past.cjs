// Past words (11 Dec 2026): the day list beside the chosen day, ranked family boards that expand, and the phone flow
// from the list to one day and back. Focus returns to the control that opened each view.
const assert = require('node:assert/strict');
const path = require('node:path');
const root = path.resolve(__dirname, '..');
const {chromium, webkit, devices} = require(require.resolve('playwright', {paths: [root, path.resolve(root, '../agent-dock')]}));
const {origin, runWithFixture, fixturePage} = require('./music_popup_unification.cjs');
const capture = process.env.WORDLE_CAPTURE;

async function check(name, engine, options, phone) {
    const browser = await engine.launch();
    try {
        const page = await fixturePage(browser, {...options, colorScheme: 'dark', reducedMotion: 'reduce'});
        const errors = [];
        page.on('pageerror', error => errors.push(error.message));
        await page.request.post(origin + '/fixture/startup/wordle-results');
        await page.request.post(origin + '/fixture/wordle-reset/86400');
        await page.goto(origin);
        await page.getByRole('button', {name: /^Games\b/}).click();
        await page.getByRole('button', {name: /^Daily Wordle\b/}).click();
        await page.getByRole('button', {name: 'Submit guess', exact: true}).waitFor();
        const panel = page.locator('.daily-wordle');
        const focused = id => page.waitForFunction(id => document.activeElement?.id === id, id);

        await page.locator('.startup-screen').waitFor({state: 'detached', timeout: 15000});
        await panel.locator('#dw-menu-open').click();
        await panel.getByRole('button', {name: 'Past words'}).click();
        const past = panel.locator('.dw-past');
        await past.waitFor();
        assert.equal(await page.locator('dialog[open]').count(), 0, 'Past words is a page, not a popup');
        assert(await panel.locator('.dw-screen').isHidden(), 'The board hides behind the page');
        const day = past.getByRole('button', {name: /the word was GRAPE/});
        await day.waitFor();
        assert.equal(await past.locator('.dw-past-day').count(), 3);
        // Typing on the page never reaches the game.
        await page.keyboard.press('q');

        if (phone) {
            assert(await past.locator('.dw-past-detail').isHidden(), 'Phones show the list first');
            await day.click();
            await focused('dw-past-day-title');
            assert(await past.locator('.dw-past-days').isHidden(), 'Phones show the day in place of the list');
        } else {
            await past.locator('.dw-past-day[aria-current="true"]').waitFor();
        }
        const players = past.locator('.dw-past-player');
        await players.first().waitFor();
        assert.deepEqual(await past.locator('.dw-past-player-text strong').allTextContents(), ['June', 'Alex (you)', 'Zoe']);
        assert.equal(await past.locator('.dw-past-answer .dw-tile').count(), 5);
        // The winner opens with the full board; another player's board opens on demand.
        assert.equal(await players.first().locator('.dw-past-player-head').getAttribute('aria-expanded'), 'true');
        assert(await players.first().locator('.dw-past-board .dw-inspect > li').first().isVisible());
        await players.nth(2).locator('.dw-past-player-head').press('Enter');
        await players.nth(2).locator('.dw-past-player-head[aria-expanded="true"]').waitFor();
        assert.equal(await players.first().locator('.dw-past-player-head').getAttribute('aria-expanded'), 'false');
        const fits = await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth &&
            [...document.querySelectorAll('.dw-past-day, .dw-past-player-head')].every(node => node.scrollWidth <= node.clientWidth + 1));
        assert(fits, 'Rows fit without sideways scroll');
        if (capture) await page.screenshot({path: path.join(capture, name + '-past.png')});

        // A finger or the wheel over the day reaches its last board, on a window lower than the day (owner, 26 Dec 2026).
        const size = page.viewportSize();
        await page.setViewportSize({width: size.width, height: 420});
        const detail = await past.locator('.dw-past-detail').boundingBox();
        const x = Math.round(detail.x + detail.width / 2), y = Math.round(detail.y + detail.height - 20);
        if (phone && engine === chromium) {
            const cdp = await page.context().newCDPSession(page);
            await cdp.send('Input.synthesizeScrollGesture', {x, y, yDistance: -900, speed: 3000});
        } else if (!phone) {
            await page.mouse.move(x, y);
            await page.mouse.wheel(0, 900);
        } else await past.locator('.dw-past-detail').evaluate(node => node.scrollBy(0, 900)); // WebKit has no swipe here.
        await page.waitForFunction(() => [...document.querySelectorAll('.dw-past-player')].at(-1).getBoundingClientRect().bottom <= innerHeight);
        assert(await page.evaluate(() => { const main = document.querySelector('.daily-wordle').closest('main'); return main.scrollHeight <= main.clientHeight; }), 'Only the lists scroll');
        await page.setViewportSize(size);

        if (phone) {
            await past.locator('#dw-past-back').click();
            await focused('dw-day-2026-11-20');
            if (capture) await page.screenshot({path: path.join(capture, name + '-past-list.png')});
        }
        await past.locator('#dw-past-back').click();
        await past.waitFor({state: 'detached'});
        await focused('dw-menu-open');
        assert.equal(await panel.locator('.dw-row').first().locator('.dw-filled').count(), 0, 'No letter was typed into the game');
        assert.deepEqual(errors, []);
        console.log(name + ': past words passed');
    } finally { await browser.close(); }
}

runWithFixture(async () => {
    await check('windows-chromium', chromium, {viewport: {width: 1280, height: 800}});
    await check('mac-webkit', webkit, {...devices['Desktop Safari'], viewport: {width: 1100, height: 760}});
    await check('android-chromium', chromium, {...devices['Pixel 7'], viewport: {width: 412, height: 760}}, true);
    await check('iphone-webkit', webkit, {...devices['iPhone 13'], viewport: {width: 390, height: 760}}, true);
}).catch(error => { console.error(error); process.exitCode = 1; });
