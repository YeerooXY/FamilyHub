// The full-screen results: the winner large, the others in a column that scrolls downward, with times and badges.
const assert = require('node:assert/strict');
const path = require('node:path');
const root = path.resolve(__dirname, '..');
const {chromium, webkit, devices} = require(require.resolve('playwright', {paths: [root, path.resolve(root, '../agent-dock')]}));
const {origin, runWithFixture, fixturePage} = require('./music_popup_unification.cjs');
const capture = process.env.WORDLE_CAPTURE;

async function check(name, engine, options) {
    const browser = await engine.launch();
    try {
        const page = await fixturePage(browser, {...options, colorScheme: 'dark', reducedMotion: 'reduce'});
        await page.request.post(origin + '/fixture/startup/wordle-results');
        await page.request.post(origin + '/fixture/wordle-reset/86400');
        await page.request.post(origin + '/fixture/wordle-member/3/true');
        await page.goto(origin);
        await page.getByRole('button', {name: /^Games\b/}).click();
        await page.getByRole('button', {name: /^Daily Wordle\b/}).click();
        await page.getByRole('button', {name: 'Submit guess', exact: true}).waitFor();
        const panel = page.locator('.daily-wordle');
        assert.equal(await panel.locator('#dw-results-open').count(), 0, name + ' no results button before finishing');
        const keys = panel.getByRole('group', {name: 'On-screen keyboard'});
        for (const word of ['slate', 'audio', 'crate']) {
            for (const letter of word.toUpperCase()) await keys.getByRole('button', {name: new RegExp('^' + letter + '(,|$)')}).click();
            await keys.getByRole('button', {name: 'Submit guess', exact: true}).click();
            await panel.locator('.dw-row').nth(['slate', 'audio', 'crate'].indexOf(word)).locator('.dw-reveal').first().waitFor();
        }
        // The win opens the player's own results first; close them to reach the button below the board.
        const own = panel.getByRole('dialog', {name: 'Alex'});
        await own.waitFor();
        await own.getByRole('button', {name: 'Close family board'}).press('Space');
        await own.waitFor({state: 'hidden'});
        // Every family member shows whole: beside the puzzle, and on a phone in the panel that comes down from the top.
        const phone = await panel.locator('#dw-family-open').isVisible();
        assert.equal(await panel.locator('.dw-family-rail').isVisible(), !phone);
        if (phone) await panel.locator('#dw-family-open').click();
        const cards = panel.locator(phone ? '.dw-mate' : '.dw-family-card');
        await cards.nth(3).waitFor();
        await page.waitForTimeout(400);
        assert(await cards.evaluateAll(nodes => nodes.length === 4 && nodes.every(node => {
            const box = node.getBoundingClientRect();
            return box.width > 0 && box.left >= 0 && box.right <= innerWidth && node.scrollWidth <= node.clientWidth + 1 && box.top >= 0;
        })), name + ' a family member is cut off ' + JSON.stringify(await cards.evaluateAll(nodes => nodes.map(node => [node.id, node.scrollWidth, node.clientWidth, node.getBoundingClientRect().toJSON()]))));
        if (capture) await page.screenshot({path: path.join(capture, name + '-family-row.png')});
        if (phone) {
            // The guesses show with their letters once your own word is done; a card opens the full board.
            assert.equal(await panel.locator('#dw-mate-june .dw-mini').innerText().then(text => text.replace(/\s/g, '').length), 10);
            const sheet = panel.locator('.dw-family-panel');
            assert.equal((await sheet.boundingBox()).y, 0);
            assert(await sheet.evaluate(node => node.scrollWidth <= node.clientWidth));
            await panel.locator('#dw-mate-june').click();
            await panel.getByRole('dialog', {name: 'June'}).waitFor();
            await page.keyboard.press('Escape');
            await page.waitForFunction(() => document.activeElement?.id === 'dw-family-open');
        }
        const opener = panel.getByRole('button', {name: 'Everyone’s results'});
        await panel.locator('#dw-results-open').waitFor({state: 'attached'});
        await panel.locator('#dw-menu-open').click();
        await opener.click();
        const dialog = panel.getByRole('dialog', {name: 'Today’s results'});
        await dialog.waitFor();
        await page.waitForFunction(() => document.querySelector('.dw-results-dialog .dw-results') === document.activeElement);

        // The winner is June: two guesses beat Alex's three, Kit's four and Zoe's six.
        const winner = dialog.locator('.dw-results-winner');
        await winner.getByRole('heading', {name: 'June'}).waitFor();
        await winner.getByText('Solved in 2 guesses').waitFor();
        assert.equal(await winner.locator('.dw-results-board-large .dw-tile').count(), 30);
        assert.equal(await winner.locator('.dw-results-board-large .dw-tile span:not(:empty)').count(), 10);
        const others = dialog.locator('.dw-results-others > li');
        assert.deepEqual(await others.locator('h3').allTextContents(), ['Alex (you)', 'Kit', 'Zoe']);
        // Alex and Kit started with the family word (SLATE); June and Zoe did not.
        assert.deepEqual(await others.locator('h3').evaluateAll(headings => headings.map(h => !!h.querySelector('.dw-results-opener'))), [true, true, false]);
        assert.equal(await winner.locator('.dw-results-opener').count(), 0);
        await others.nth(0).getByRole('img', {name: 'Started with the family word', exact: true}).waitFor();
        assert.match(await others.nth(1).locator('.dw-results-board').getAttribute('aria-label'), /Started with the family word\. Guess 1: S, absent/);
        await others.nth(1).getByText('Solved in 4 guesses, 1:14').waitFor();
        await others.nth(1).getByText('Hard Mode rules').waitFor();
        await others.nth(2).getByText('Unsolved, 2:22').waitFor();
        await others.nth(2).getByText('Unlucky finish').waitFor();
        assert.match(await others.nth(1).locator('.dw-results-board').getAttribute('aria-label'), /Kit\. Solved in 4 guesses.*Guess 4: C, right spot/);

        // The column scrolls downward and nothing overflows sideways.
        assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true, name + ' fits the viewport');
        assert.equal(await dialog.evaluate(node => node.scrollWidth <= node.clientWidth), true, name + ' no sideways scroll');
        const box = await dialog.boundingBox();
        const viewport = page.viewportSize();
        assert(box.width >= viewport.width - 1 && box.height >= viewport.height - 1, name + ' covers the window');
        if (capture) await page.screenshot({path: path.join(capture, name + '-results.png')});

        await page.keyboard.press('Escape');
        await dialog.waitFor({state: 'hidden'});
        await page.waitForFunction(() => document.activeElement?.id === 'dw-menu-open');
        console.log(name + ': group results passed');
    } finally { await browser.close(); }
}

runWithFixture(async () => {
    await check('windows-chromium', chromium, {viewport: {width: 1280, height: 800}});
    await check('android-chromium', chromium, {...devices['Pixel 7']});
    await check('iphone-webkit', webkit, {...devices['iPhone 13']});
    await check('mac-webkit', webkit, {...devices['Desktop Safari'], viewport: {width: 1100, height: 760}});
}).catch(error => { console.error(error); process.exitCode = 1; });
