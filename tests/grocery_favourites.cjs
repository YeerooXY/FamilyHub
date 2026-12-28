// Favourites, their offers, and "Sold here" in Groceries (28 Dec 2026), on the four default browser profiles and a phone on its side.
// PROFILE=<name> runs one profile, GROCERIES_CAPTURE=<folder> saves screenshots and FAMILYHUB_LANGUAGE=hu checks the Hungarian layout.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const root = path.resolve(__dirname, '..');
const {chromium, webkit, devices} = require(require.resolve('playwright', {paths: [root, path.resolve(root, '../agent-dock')]}));
const {origin, runWithFixture, fixturePage} = require('./music_popup_unification.cjs');
const capture = process.env.GROCERIES_CAPTURE;

const profiles = [
    ['windows-chromium-1280', chromium, {viewport: {width: 1280, height: 720}}],
    ['mac-webkit-1280', webkit, {viewport: {width: 1280, height: 800}, deviceScaleFactor: 2}],
    ['android-chrome-360', chromium, {...devices['Pixel 7'], viewport: {width: 360, height: 700}}],
    ['iphone-safari-13', webkit, devices['iPhone 13']],
    ['android-sideways', chromium, {...devices['Pixel 7'], viewport: {width: 780, height: 360}}],
];
const plain = text => text.replace(/\u00a0/g, ' ').replace(/\s+/g, ' ').trim();
const set = state => fetch(origin + '/fixture/' + state, {method: 'POST'});

async function check(name, engine, options) {
    const hungarian = process.env.FAMILYHUB_LANGUAGE === 'hu';
    const browser = await engine.launch();
    try {
        await set('groceries/shops');
        const page = await fixturePage(browser, {...options, colorScheme: 'dark'});
        page.setDefaultTimeout(8000);
        const errors = [];
        page.on('pageerror', error => errors.push(error.message));
        const at = id => page.locator('#' + id);
        const active = id => page.waitForFunction(id => document.activeElement?.id === id, id, {timeout: 6000})
            .catch(async () => assert.fail(`${name}: focus is on ${await page.evaluate(() => document.activeElement?.id || document.activeElement?.tagName)}, not on ${id}`));
        const shot = async part => { if (capture) { await page.waitForTimeout(600); await page.screenshot({path: path.join(capture, `${name}-${part}.png`)}); } };
        const fits = async part => { await page.waitForTimeout(350); assert.deepEqual(await page.evaluate(() => {
            const wrong = [], width = document.documentElement.clientWidth, content = document.getElementById('content'), sheet = document.querySelector('dialog[open]');
            if (document.documentElement.scrollWidth > width + 1 || content.scrollWidth > content.clientWidth + 1) wrong.push('scrolls sideways');
            if (sheet && sheet.scrollWidth > sheet.clientWidth + 1) wrong.push('the sheet scrolls sideways');
            for (const button of (sheet ?? document).querySelectorAll('.gro-page button, dialog[open] button')) {
                const box = button.getBoundingClientRect();
                if (box.width && !button.matches('.shelf-arrow, .dialog-heading button') && (box.width < 43.5 || box.height < 43.5)) wrong.push(`${button.id} is ${box.width | 0} x ${box.height | 0}`);
                if (sheet && box.width && (box.right > width + 1 || box.left < -1)) wrong.push(`${button.id} leaves the window`);
            }
            for (const text of document.querySelectorAll('.gro-good-price, .gro-good-with, .gro-table :is(th, td:not(:has(.gro-link))), .gro-link, dialog[open] button, .gro-scan-prices li'))
                if (text.scrollWidth > text.clientWidth + 1 && getComputedStyle(text).display !== 'inline') wrong.push('cut: ' + text.textContent.trim());
            return wrong;
        }), [], `${name} ${part}`); };
        const text = async selector => plain(await page.locator(selector).first().innerText());
        const wait = async (find, wanted, what) => {
            let seen;
            for (let turn = 0; turn < 40; turn++) { seen = await find(); if (JSON.stringify(seen) === JSON.stringify(wanted)) return; await page.waitForTimeout(150); }
            assert.deepEqual(seen, wanted, `${name} ${what}`);
        };

        await page.route('**/fh-art/**', route => route.fulfill({contentType: 'image/svg+xml',
            body: '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 10 10"><circle cx="5" cy="5" r="4" fill="#c64"/></svg>'}));
        await page.request.post(origin + '/fixture/startup/default');
        await page.goto(origin);
        await page.getByRole('button', {name: hungarian ? /^Bevásárlás\b/ : /^Groceries\b/}).click();
        await page.locator('.gro-shelf').first().waitFor();

        // The heart on a product's page puts it on the shop's first shelves, and its offer in front of all others.
        await page.locator('#gro-row-liked').waitFor({state: 'detached'});
        await page.locator('[id$="-p-butter"].gro-good-open').first().click();
        await at('gro-like').waitFor();
        await fits('butter');
        assert.equal(await at('gro-like').getAttribute('aria-pressed'), 'false');
        assert.match(await text('#gro-online'), /^Auchan .*1\s?299\s?Ft ?899\s?Ft$/, 'Auchan stands beside the family\'s shops');
        await at('gro-like').focus();
        await page.keyboard.press('Space');
        await wait(() => at('gro-like').getAttribute('aria-pressed'), 'true', 'the heart');
        await active('gro-like');
        await shot('liked');
        await page.waitForTimeout(400);
        await at('gro-back').click();
        await at('gro-liked-offers-p-butter').waitFor();
        await at('gro-liked-p-butter').waitFor();
        assert.equal(await page.locator('.gro-shelf h3').first().getAttribute('id'), 'gro-shelf-liked-offers');
        await page.evaluate(() => { document.getElementById('content').scrollTop = 0; });
        await fits('front');
        await shot('favourites');

        // A change the server refuses goes back.
        await page.locator('[id$="-p-soap"].gro-good-open').first().click();
        await at('gro-like').click();
        await wait(() => at('gro-like').getAttribute('aria-pressed'), 'false', 'the heart goes back');
        await page.locator('[role=alert]').getByText(hungarian ? /kedvenceket nem/ : /favourites could not/).first().waitFor();
        await at('gro-back').click();

        // Seen at a shop that does not list it: it stands on that shop's shelves with Auchan's price.
        const find = async () => { await at('gro-goods-find').fill('serrano'); await at('gro-found-p-serrano').click(); await at('gro-sold-lidl-1').waitFor(); };
        await find();
        await fits('serrano');
        assert.equal(await page.locator('.gro-sold[aria-pressed="true"]').count(), 0);
        const middles = await page.evaluate(() => ['gro-sold-lidl-1', 'gro-enter-lidl-1'].map(id => { const box = document.getElementById(id).getBoundingClientRect(); return box.top + box.height / 2; }));
        assert.ok(Math.abs(middles[0] - middles[1]) < 1, `${name}: both buttons of a row share one line, ${middles}`);
        await at('gro-sold-lidl-1').focus();
        await page.keyboard.press('Enter');
        await wait(() => at('gro-sold-lidl-1').getAttribute('aria-pressed'), 'true', 'sold here');
        await active('gro-sold-lidl-1');
        assert.equal(await page.locator('.gro-sold[aria-pressed="true"]').count(), 1);
        await fits('sold');
        await at('gro-sold-lidl-1').scrollIntoViewIfNeeded();
        await shot('sold');
        await page.waitForTimeout(400);
        await at('gro-back').click();
        await at('gro-goods-find').fill('');
        await at('gro-to-meat').click();
        await at('gro-in-p-serrano').waitFor();
        await fits('aisle');
        await at('gro-in-p-serrano').click();
        await wait(() => at('gro-sold-lidl-1').getAttribute('aria-pressed'), 'true', 'it stays');
        await at('gro-sold-lidl-1').click();
        await wait(() => at('gro-sold-lidl-1').getAttribute('aria-pressed'), 'false', 'taken back');
        assert.deepEqual(errors, [], name + ' page errors');
        console.log(`ok ${name}`);
    } finally {
        await browser.close();
    }
}

runWithFixture(async () => {
    if (capture) fs.mkdirSync(capture, {recursive: true});
    const only = process.env.PROFILE || process.argv[2];
    for (const [name, engine, options] of profiles) if (!only || name.startsWith(only)) await check(name, engine, options);
});
