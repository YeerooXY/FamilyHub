const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const root = path.resolve(__dirname, '..');
const {chromium, webkit, devices} = require(require.resolve('playwright', {paths: [root, path.resolve(root, '../agent-dock')]}));
const {origin, runWithFixture, fixturePage} = require('./music_popup_unification.cjs');
const output = process.env.FITNESS_CAPTURE;

const profiles = [
    ['windows-1280', chromium, {viewport: {width: 1280, height: 900}}],
    ['mac-webkit-850', webkit, {...devices['Desktop Safari'], viewport: {width: 850, height: 900}}],
    ['android-chrome-390', chromium, {...devices['Pixel 7'], viewport: {width: 390, height: 844}}],
    ['iphone-webkit-390', webkit, {...devices['iPhone 13'], viewport: {width: 390, height: 844}}]
];
const focusedId = page => page.evaluate(() => document.activeElement?.id || document.activeElement?.tagName);
const expectFocus = async (page, id, label) => {
    await page.waitForFunction(expected => document.activeElement?.id === expected, id, {timeout: 3000}).catch(() => {});
    assert.equal(await focusedId(page), id, label);
};
const noOverflow = page => page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth);
async function shoot(page, name, label) {
    if (!output) return;
    fs.mkdirSync(output, {recursive: true});
    await page.screenshot({path: path.join(output, `${name}-${label}.png`)});
}
const next = page => page.locator('#fit-setup-next').click();
// A ruler moves by keyboard; the keys are the same on every device.
async function ruler(page, id, key, times) {
    await page.locator('#' + id + '[data-ready="true"]').waitFor();
    await page.locator('#' + id).focus();
    for (let i = 0; i < times; i++) await page.keyboard.press(key);
}

async function run(name, engine, options) {
    const browser = await engine.launch();
    try {
        const page = await fixturePage(browser, {...options, colorScheme: 'dark'});
        const errors = [];
        page.on('pageerror', error => errors.push(error.message));
        await page.request.post(origin + '/fixture/fitness/reset');
        await page.goto(origin + '/outage/fitness');

        // Setup, phase one: about you.
        await page.locator('#fit-birth-year').waitFor();
        // The app shell draws the page title; the Fitness screens add no second one.
        assert.equal(await page.locator('.fit-page h1').count(), 0, name + ' no second page title');
        await shoot(page, name, '1-birth');
        await next(page);
        await page.getByText('Enter your birth date.').waitFor();
        await page.locator('#fit-birth-year').selectOption('1990');
        await page.locator('#fit-birth-month').selectOption('5');
        await page.locator('#fit-birth-day').selectOption('17');
        await next(page);
        await expectFocus(page, 'fit-step-title', name + ' focus on the new step');
        await page.locator('#fit-sex-female').click();
        await page.waitForSelector('#fit-sex-female[aria-pressed="true"]', {timeout: 3000});
        await next(page);
        await ruler(page, 'fit-weight', 'ArrowRight', 15);
        await page.waitForFunction(() => document.querySelector('#fit-weight').getAttribute('aria-valuenow') === '71.5');
        await shoot(page, name, '2-weight');
        await next(page);
        await ruler(page, 'fit-height', 'ArrowRight', 5);
        await next(page);

        // Phase two: devices, days, exercises per muscle group.
        await page.locator('#fit-device-phone').click();
        await next(page);
        for (const day of [0, 2, 4]) await page.locator('#fit-day-' + day).click();
        await shoot(page, name, '3-days');
        await next(page);
        await page.locator('#fit-ex-bench-press').waitFor();
        await shoot(page, name, '4-exercises');
        await page.locator('#fit-ex-bench-press').click();
        await page.locator('#fit-ex-push-up').click();
        await next(page);
        for (const id of ['barbell-row', 'overhead-press', 'bicep-curl', 'squat', 'plank']) {
            await page.locator('#fit-ex-' + id).waitFor();
            await page.locator('#fit-ex-' + id).click();
            await next(page);
        }
        // Phase three: goal.
        await page.locator('#fit-goal-lose').click();
        await shoot(page, name, '5-goal');
        await next(page);
        await ruler(page, 'fit-target', 'ArrowLeft', 10);
        await next(page);
        await ruler(page, 'fit-weeks', 'ArrowRight', 4);
        await page.waitForFunction(() => document.querySelector('#fit-weeks').getAttribute('aria-valuenow') === '16');
        await next(page);
        // The finish: a checkmark draws, then the home screen opens with focus on the first tile.
        await page.getByText('OK!', {exact: true}).waitFor();
        await shoot(page, name, '6-done');
        await page.locator('#fit-tile-lift').waitFor({timeout: 8000});
        await expectFocus(page, 'fit-tile-lift', name + ' focus on the first tile');
        assert.equal(await page.locator('.fit-tile').count(), 6, name + ' six tiles');
        await page.getByText(/days left/).waitFor();
        await shoot(page, name, '7-home');
        assert.equal(await noOverflow(page), true, name + ' home fits the viewport');

        // Lift: the day breakdown, then back to the tile that opened it.
        await page.locator('#fit-tile-lift').click();
        await expectFocus(page, 'fit-screen-title', name + ' focus on the screen title');
        assert.equal(await page.getByRole('heading', {name: 'Lift'}).count(), 1, name + ' the screen title shows once');
        await page.locator('.fit-week').waitFor();
        await shoot(page, name, '8-lift');
        assert.equal(await noOverflow(page), true, name + ' lift fits the viewport');
        await page.locator('#fit-back').click();
        await expectFocus(page, 'fit-tile-lift', name + ' back returns to the tile');
        for (const tile of ['settings', 'results', 'records', 'history', 'treadmill']) {
            await page.locator('#fit-tile-' + tile).click();
            await page.locator('#fit-back').waitFor();
            assert.equal(await noOverflow(page), true, name + ' ' + tile + ' fits the viewport');
            if (tile === 'settings') await shoot(page, name, '9-settings');
            await page.locator('#fit-back').click();
            await expectFocus(page, 'fit-tile-' + tile, name + ' back from ' + tile);
        }
        assert.deepEqual(errors, [], name + ' no page errors');
        console.log('PASS', name, 'fitness app setup, home and screens');
    } finally {
        await browser.close();
    }
}

runWithFixture(async () => {
    for (const [name, engine, options] of profiles) await run(name, engine, options);
}).catch(error => { console.error(error); process.exitCode = 1; });
