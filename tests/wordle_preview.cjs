// An administrator can practise tomorrow's puzzle: nothing is saved, the keyboard and the keys work, focus stays in the dialog.
const assert = require('node:assert/strict');
const path = require('node:path');
const root = path.resolve(__dirname, '..');
const {chromium, webkit, devices} = require(require.resolve('playwright', {paths: [root, path.resolve(root, '../agent-dock')]}));
const {origin, runWithFixture, fixturePage} = require('./music_popup_unification.cjs');
const capture = process.env.WORDLE_CAPTURE;

async function check(name, engine, options, admin) {
    const browser = await engine.launch();
    try {
        const page = await fixturePage(browser, {...options, colorScheme: 'dark', reducedMotion: 'reduce'});
        await page.request.post(origin + '/fixture/startup/' + (admin ? 'health-admin' : 'default'));
        await page.request.post(origin + '/fixture/wordle-reset/86400');
        await page.request.post(origin + '/fixture/wordle-member/-1/false');
        // The script that opens the menu comes late, as on a slow phone: a tap before that still counts.
        await page.route(/\/daily-wordle\.js/, async route => { await new Promise(done => setTimeout(done, 900)); await route.continue(); });
        await page.goto(origin);
        await page.getByRole('button', {name: /^Games\b/}).click();
        await page.getByRole('button', {name: /^Daily Wordle\b/}).click();
        await page.getByRole('button', {name: 'Submit guess', exact: true}).waitFor();
        const panel = page.locator('.daily-wordle');
        const opener = panel.locator('#dw-preview-open');
        if (!admin) {
            assert.equal(await opener.count(), 0, name + ' only administrators see the button');
            return;
        }
        await panel.locator('#dw-menu-open').click();
        await opener.click();
        const dialog = panel.getByRole('dialog', {name: 'Tomorrow’s puzzle'});
        await dialog.waitFor();
        await page.waitForFunction(() => document.querySelector('.dw-preview-dialog .dw-preview') === document.activeElement);
        const keys = dialog.getByRole('group', {name: 'On-screen keyboard'});
        const row = number => dialog.locator('.dw-row').nth(number - 1);

        // Physical keys and the on-screen keys both work; an unknown word is refused.
        await page.keyboard.type('zzzzz');
        await page.keyboard.press('Enter');
        await dialog.getByText('This word isn’t accepted. Try another.').waitFor();
        for (let i = 0; i < 5; i++) await page.keyboard.press('Backspace');
        for (const letter of 'SLATE') await keys.getByRole('button', {name: letter, exact: true}).click();
        await keys.getByRole('button', {name: 'Submit guess', exact: true}).click();
        await dialog.locator('.dw-row[aria-label*="S, absent"]').first().waitFor();
        assert.match(await row(1).getAttribute('aria-label'), /S, absent.*A, right spot/);
        assert.equal(await dialog.getByText('Not solved.').count(), 0);
        await page.keyboard.type('crate');
        await page.keyboard.press('Enter');
        await dialog.getByText('Solved in 2 guesses').waitFor();
        await dialog.getByText('Guess 1: 2,000 words left').waitFor();
        assert.equal(await dialog.getByRole('group', {name: 'On-screen keyboard'}).count(), 0, name + ' the keyboard gives way to the result');
        assert.equal(await dialog.evaluate(node => node.scrollWidth <= node.clientWidth), true, name + ' no sideways scroll');
        assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true, name + ' fits the viewport');
        if (capture) await page.screenshot({path: path.join(capture, name + '-preview.png')});

        // Today's puzzle is untouched: its board is still empty behind the dialog.
        assert.equal(await panel.locator('.dw-board').first().locator('.dw-tile span:not(:empty)').count(), 0);
        await dialog.getByRole('button', {name: 'Try again'}).click();
        await page.waitForFunction(() => document.querySelector('.dw-preview-dialog .dw-preview') === document.activeElement);
        await page.waitForFunction(() => document.querySelectorAll('.dw-preview-dialog .dw-tile span:not(:empty)').length === 0);
        await page.keyboard.press('Escape');
        await dialog.waitFor({state: 'hidden'});
        await page.waitForFunction(() => document.activeElement?.id === 'dw-menu-open');
        console.log(name + ': tomorrow’s puzzle preview passed');
    } finally { await browser.close(); }
}

runWithFixture(async () => {
    await check('windows-chromium', chromium, {viewport: {width: 1280, height: 900}}, true);
    await check('windows-chromium-family', chromium, {viewport: {width: 1280, height: 900}}, false);
    await check('android-chromium', chromium, {...devices['Pixel 7']}, true);
    await check('iphone-webkit', webkit, {...devices['iPhone 13']}, true);
}).catch(error => { console.error(error); process.exitCode = 1; });
