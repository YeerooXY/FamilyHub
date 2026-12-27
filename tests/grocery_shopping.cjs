// Shopping together (27 Dec 2026): someone asks this person to shop, the shop page by aisle, ticks without a connection,
// what June does meanwhile, the bill afterwards and the month's spending, on the four default browser profiles.
// GROCERIES_CAPTURE=<folder> saves screenshots.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const root = path.resolve(__dirname, '..');
const {chromium, webkit, devices} = require(require.resolve('playwright', {paths: [root, path.resolve(root, '../agent-dock')]}));
const {origin, runWithFixture, fixturePage} = require('./music_popup_unification.cjs');
const capture = process.env.GROCERIES_CAPTURE;

const profiles = [
    ['windows-chromium-1280', chromium, {viewport: {width: 1280, height: 800}}],
    ['mac-webkit-1280', webkit, {viewport: {width: 1280, height: 800}, deviceScaleFactor: 2}],
    ['android-chrome-pixel7', chromium, devices['Pixel 7']],
    ['iphone-safari-13', webkit, devices['iPhone 13']],
];

async function check(name, engine, options) {
    const browser = await engine.launch();
    try {
        const june = what => fetch(origin + '/fixture/groceries/june/' + what, {method: 'POST'});
        await fetch(origin + '/fixture/groceries/asked', {method: 'POST'});
        const page = await fixturePage(browser, {...options, colorScheme: 'dark'});
        page.setDefaultTimeout(15000);
        const errors = [];
        page.on('pageerror', error => errors.push(error.message));
        const active = id => page.waitForFunction(id => document.activeElement?.id === id, id);
        const fits = async label => assert(await page.evaluate(() => { const main = document.getElementById('content');
            return document.documentElement.scrollWidth <= document.documentElement.clientWidth + 1 && main.scrollWidth <= main.clientWidth + 1; }), `${name} ${label} spills sideways`);
        const shot = async label => { if (capture) { await page.waitForTimeout(500); await page.screenshot({path: path.join(capture, `${name}-${label}.png`)}); } };
        await page.request.post(origin + '/fixture/startup/default');
        await page.goto(origin);

        // The request shows on the first screen and leads to the list.
        await page.locator('#grocery-ask').waitFor();
        assert.match(await page.locator('#grocery-ask-heading').textContent(), /^June asked you to do the shopping$/);
        await shot('asked');
        await page.locator('#grocery-ask-open').click();
        await page.locator('.gro-trip').getByText('June asked you to do the shopping').waitFor();
        await page.locator('#grocery-ask').waitFor({state: 'detached'});
        await fits('list');
        await shot('list');

        // The shop: every item under its aisle, large rows, nothing moves when one is ticked.
        await page.locator('#gro-trip-start').click();
        await active('gro-shop-title');
        assert.deepEqual(await page.locator('.gro-shop-aisle h3').allTextContents(), ['Produce', 'Dairy and eggs', 'Bakery']);
        const take = text => page.locator('.gro-take', {hasText: text});
        const top = async text => Math.round((await take(text).boundingBox()).y);
        assert((await take('Bananas').boundingBox()).height >= 56, name + ' rows for a thumb');
        await page.waitForFunction(() => document.getAnimations().every(entry => entry.playState !== 'running' || entry.effect.getTiming().iterations === Infinity));
        const place = await top('Tomatoes');
        await take('Bananas').focus();
        await page.keyboard.press('Space');
        await page.waitForFunction(() => document.querySelector('.gro-take[aria-checked="true"]')?.textContent.includes('Bananas'));
        assert.equal(await top('Tomatoes'), place, name + ' rows stay where they are');
        assert.match(await page.evaluate(() => document.activeElement.textContent), /Bananas/, name + ' focus stays on the row');
        await page.locator('.gro-shop-count', {hasText: '2 of 5'}).waitFor();
        await fits('shop');
        await shot('shop');
        const button = await page.locator('#gro-shop-finish').boundingBox();
        const parts = await page.locator('.gro-shop-head, .gro-shop-aisle, #gro-shop-finish').evaluateAll(nodes => nodes.map(node => node.getBoundingClientRect()).map(box => [Math.round(box.x), Math.round(box.width)].join()));
        assert.equal(new Set(parts).size, 1, `${name} one column: ${parts}`);
        assert(button.height < 60, name + ' Finish is a button, not a block');
        assert(await page.evaluate(({x, y}) => !!document.elementFromPoint(x, y)?.closest('#gro-shop-finish'), {x: button.x + button.width / 2, y: button.y + button.height / 2}), name + ' Finish painted on top');

        // June takes the milk and adds something: both arrive here.
        await june('shops'); await june('takes-milk'); await june('adds-paprika');
        await take('Paprika').waitFor();
        await take('Milk').getByText('June has it').waitFor({state: 'attached'});

        // Without a connection a tick counts at once, survives a restart of the app and is sent later.
        await page.request.post(origin + '/fixture/groceries/line/off');
        await take('Tomatoes').click();
        await page.waitForFunction(() => [...document.querySelectorAll('.gro-take[aria-checked="true"]')].some(row => row.textContent.includes('Tomatoes')));
        await page.locator('.gro-shop-end').getByText('No connection. Your ticks are kept on this device.').waitFor();
        await shot('no-signal');
        await page.locator('#gro-shop-finish').click();
        await page.locator('#gro-error').getByText('Finish when you are connected again.', {exact: false}).waitFor();
        await page.reload();
        await page.getByRole('button', {name: /^Groceries\b/}).click();
        await page.locator('#gro-tab-list').click();
        await page.locator('#gro-trip-start', {hasText: 'Continue shopping'}).click();
        assert.equal(await take('Tomatoes').getAttribute('aria-checked'), 'true', name + ' the tick is still here');
        await page.request.post(origin + '/fixture/groceries/line/on');
        await page.locator('.gro-shop-end .gro-hint').waitFor({state: 'detached', timeout: 25000});

        // Finishing takes along what this person bought, then asks for the bill.
        await page.locator('#gro-shop-finish').click();
        await active('gro-bill-total');
        await page.locator('#gro-bill-save').click();
        await page.locator('#gro-bill-problem', {hasText: 'Write the total as a number.'}).waitFor();
        await active('gro-bill-total');
        await page.locator('#gro-bill-total').fill('8 450 Ft');
        await page.locator('.gro-bill-shops').getByRole('button', {name: 'Lidl'}).click();
        await fits('bill');
        assert.equal(await page.locator('#gro-bill-problem').textContent(), '', name + ' the note goes when the total is typed');
        await shot('bill');
        await page.locator('#gro-bill-save').click();
        await page.locator('#gro-spending-open .gro-price', {hasText: /^8.450.Ft$/}).waitFor();
        assert.notEqual(await page.evaluate(() => document.activeElement?.tagName), 'BODY');
        const rows = await page.locator('.gro-item .gro-name-text').allTextContents();
        assert.deepEqual(rows.sort(), ['Bread', 'Milk', 'Paprika'], name + ' the rest stays, and what June bought is hers');
        await page.locator('.gro-trip').getByText('June is shopping').waitFor();
        await shot('june-shops');

        // The month, the month before, and a change to a bill.
        await page.locator('#gro-spending-open').click();
        await active('gro-spending-title');
        await page.locator('.gro-month b', {hasText: /^8.450.Ft$/}).waitFor();
        await fits('spending');
        await shot('spending');
        await page.locator('.gro-spending .gro-name').click();
        await active('gro-bill-total');
        assert.equal(await page.locator('#gro-bill-total').inputValue(), '8450');
        await page.locator('#gro-bill-total').fill('8500');
        await page.keyboard.press('Enter');
        await page.locator('.gro-month b', {hasText: /^8.500.Ft$/}).waitFor();
        await page.locator('#gro-month-before').click();
        await page.locator('.gro-month b', {hasText: /^24.310.Ft$/}).waitFor();
        await page.locator('#gro-month-after').click();
        await page.locator('.gro-spending .gro-name').click();
        await page.locator('#gro-bill-delete').click();
        await page.getByText('No bills in this month.').waitFor();
        await active('gro-bill-add');
        await page.locator('#gro-back').click();
        await active('gro-spending-open');

        // Asking someone else. June is at the shop already, so she cannot be asked again.
        await page.locator('#gro-ask-open').click();
        const people = page.locator('#gro-ask-sheet');
        await people.locator('.gro-pick', {hasText: 'June'}).getByText('Shopping now').waitFor();
        await shot('people');
        const other = people.locator('.gro-pick:not([aria-disabled="true"])').first();
        if (await other.count()) {
            const who = await other.locator('b').textContent();
            await other.click();
            await page.locator('.gro-trip').getByText(`You asked ${who} to do the shopping`).waitFor();
            await page.getByRole('button', {name: 'Take back'}).click();
            await page.getByText(`You asked ${who} to do the shopping`).waitFor({state: 'detached'});
            await active('gro-trip-start');
        } else {
            await page.keyboard.press('Escape');
            await active('gro-ask-open');
        }
        assert.deepEqual(errors, [], name + ' page errors');
        console.log(`ok ${name}`);
    } finally {
        await fetch(origin + '/fixture/groceries/line/on', {method: 'POST'});
        await browser.close();
    }
}

runWithFixture(async () => {
    if (capture) fs.mkdirSync(capture, {recursive: true});
    const only = process.env.PROFILE || process.argv[2];
    for (const [name, engine, options] of profiles) if (!only || name.startsWith(only)) await check(name, engine, options);
});
