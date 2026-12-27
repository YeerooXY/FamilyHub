// Prices on the shopping list (23 Dec 2026): choosing the family's shops, the best place for the list, sorting by shop,
// and picking the product an item means, on the four default browser profiles. The fixture is shared, so profiles run
// in turn. GROCERIES_CAPTURE=<folder> saves screenshots.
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
    ['android-chrome-360', chromium, {...devices['Pixel 7'], viewport: {width: 360, height: 760}}],
    ['iphone-safari-13', webkit, devices['iPhone 13']],
];
const plain = text => text.replace(/\u00a0/g, ' ').trim();
const focused = (page, id) => page.waitForFunction(id => document.activeElement?.id === id, id, {timeout: 6000});
const noSideways = async (page, label) => assert(await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth + 1
    && [...document.querySelectorAll('dialog[open]')].every(d => d.scrollWidth <= d.clientWidth + 1)), label + ' spills sideways');

async function check(name, engine, options) {
    const browser = await engine.launch();
    const shot = async (page, part) => { if (capture) { await page.waitForTimeout(500); await page.screenshot({path: path.join(capture, `${name}-${part}.png`)}); } };
    try {
        await fetch(origin + '/fixture/groceries/default', {method: 'POST'});
        const page = await fixturePage(browser, {...options, colorScheme: 'dark'});
        const errors = [];
        page.on('pageerror', error => errors.push(error.message));
        await page.request.post(origin + '/fixture/startup/default');
        await page.goto(origin);
        await page.getByRole('button', {name: /^Groceries\b/}).click();
        await page.locator('#gro-tab-list').click();
        const screen = page.locator('.gro-page');
        const row = text => screen.locator('.gro-item', {hasText: text});
        await row('Bananas').waitFor();
        assert.equal(await row('Bananas').locator('.gro-price').count(), 0, name + ' no prices before shops are chosen');

        // Choosing shops: the list offers it, a search finds branches, and one branch per shop stays chosen.
        await page.locator('#gro-plan-open', {hasText: 'See prices at your shops'}).click();
        await focused(page, 'gro-plan-title');
        await shot(page, 'no-shops');
        await page.locator('#gro-shops-open').click();
        await focused(page, 'gro-shops-search');
        for (const [text, id] of [['Lidl', 'lidl-1'], ['Penny', 'penny-1'], ['Spar', 'spar-1'], ['Spar', 'spar-2']]) {
            await page.locator('#gro-shops-search').fill(text);
            await page.locator(`#gro-shop-${id}[aria-checked="false"]`).click();
            await page.locator(`#gro-shop-${id}[aria-checked="true"]`).waitFor();
        }
        assert.equal(await page.locator('#gro-shop-spar-1').getAttribute('aria-checked'), 'false', name + ' another Spar takes the first one\'s place');
        await page.locator('#gro-shops-search').fill('nowhere');
        await page.getByText('No shop found.').waitFor();
        await page.locator('#gro-shops-search').fill('');
        await page.waitForFunction(() => document.querySelectorAll('#gro-shops-sheet [role=checkbox][aria-checked="true"]').length === 3);
        await noSideways(page, name + ' shops');
        await shot(page, 'shops');
        await page.keyboard.press('Escape');
        await focused(page, 'gro-shops-open');

        // Lidl alone 1358 (bananas, tomatoes, milk, bread); nothing is cheaper at Penny, so no pair yet.
        await screen.locator('.gro-total[data-best]').waitFor();
        assert.equal(plain(await screen.locator('.gro-total[data-best]').innerText()).replace(/\s+/g, ' '), 'Lidl 1 358 Ft Cheapest', name);
        assert.equal(await page.locator('#gro-sort-shops').count(), 0);
        assert.match(plain(await screen.locator('.gro-plan').innerText()), /Not found here: Bread/, name + ' Spar says what it lacks');
        await page.locator('#gro-back').click();
        await focused(page, 'gro-plan-open');

        // A new item gets its price without a refresh, and a second shop becomes worth it.
        await page.locator('#gro-add-field').fill('1 kg pork chops');
        await page.keyboard.press('Enter');
        await row('pork chops').locator('.gro-price', {hasText: '169'}).waitFor();
        await page.locator('#gro-add-field').fill('paprika powder');
        await page.keyboard.press('Enter');
        await row('paprika powder').locator('.gro-price[data-none]').waitFor();
        await page.waitForFunction(() => document.querySelector('#gro-plan-open')?.textContent.includes('Lidl and Penny'));
        const strip = plain(await page.locator('#gro-plan-open').innerText()).replace(/\s+/g, ' ');
        assert.equal(strip, 'Lidl and Penny 366 Ft less than Lidl alone 2 527 Ft', name);
        assert.equal(await row('Milk').locator('.gro-shop').textContent(), 'Same price everywhere');
        assert.equal(await row('Bananas').locator('.gro-shop').textContent(), 'Lidl');
        const cut = await page.evaluate(() => [...document.querySelectorAll('.gro-item')].filter(row => {
            const price = row.querySelector('.gro-price')?.getBoundingClientRect(), name = row.querySelector('.gro-lines').getBoundingClientRect(), who = row.querySelector('.gro-who')?.getBoundingClientRect();
            return price && (name.right > price.left + 1 || who && price.right > who.left + 1);
        }).length);
        assert.equal(cut, 0, name + ' a price overlaps its neighbour');
        await noSideways(page, name + ' priced list');
        const right = async selector => { const box = await page.locator(selector).boundingBox(); return box.x + box.width; };
        assert(Math.abs(await right('#gro-add-button') - await right('.gro-items >> nth=0')) < 1, name + ' the add field lines up with the rows');
        await page.evaluate(() => { scrollTo(0, 0); document.querySelector('#content')?.scrollTo(0, 0); });
        await shot(page, 'list');

        // Where to shop, then the list by shop; the sorting survives reopening the app.
        await page.locator('#gro-plan-open').click();
        await focused(page, 'gro-plan-title');
        const plan = plain(await screen.locator('.gro-plan').innerText());
        assert.match(plan, /Saves 366 Ft\. Buy at Penny: pork chops\. The rest at Lidl\./);
        assert.match(plan, /paprika powder/);
        await noSideways(page, name + ' plan');
        await shot(page, 'plan');
        await page.locator('#gro-sort-shops').click();
        await focused(page, 'gro-plan-open');
        assert.deepEqual(await screen.locator('.gro-heading').allTextContents(), ['Lidl', 'Penny', 'No price', 'In the basket'], name + ' shops as headings');
        assert.match(await screen.locator('#gro-aisle-penny-1 + .gro-items').textContent(), /pork chops/);
        await shot(page, 'by-shop');
        await page.reload();
        await page.getByRole('button', {name: /^Groceries\b/}).click();
        await page.locator('#gro-tab-list').click();
        await page.locator('#gro-aisle-penny-1').waitFor();
        await row('pork chops').getByRole('checkbox').click(); // the last thing at Penny
        await page.locator('#gro-aisle-penny-1').waitFor({state: 'detached'});
        await page.waitForFunction(() => document.querySelector('#gro-plan-open .gro-price')?.textContent.replace(/\D/g, '') === '1358');
        await page.locator('#gro-sort-aisles').click();
        await page.locator('#gro-aisle-produce').waitFor();
        await focused(page, 'gro-plan-open');

        // One product for milk, chosen by keyboard; then no price at all.
        await row('Milk').locator('.gro-name').click();
        const sheet = page.getByRole('dialog', {name: 'Milk'});
        await sheet.getByRole('radio', {name: /^Any milk/}).waitFor();
        assert(await sheet.getByRole('radio', {name: /^Any milk/}).isChecked());
        await noSideways(page, name + ' item sheet');
        const radius = id => page.locator(id).evaluate(node => getComputedStyle(node).borderRadius);
        assert.equal(await radius('#gro-edit-aisle'), await radius('#gro-edit-amount'), name + ' fields share one shape');
        await shot(page, 'item');
        // The sheet may still be sliding in.
        await page.waitForFunction(() => { const r = document.querySelector('#gro-save').getBoundingClientRect();
            return r.bottom <= innerHeight && document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2)?.closest('#gro-save'); }, null, {timeout: 3000})
            .catch(() => assert.fail(name + ' Save in reach'));
        await sheet.getByRole('radio', {name: /^penny own brand/}).check();
        await sheet.locator('#gro-save').click();
        await sheet.waitFor({state: 'hidden'});
        await page.waitForFunction(() => [...document.querySelectorAll('.gro-item')].find(r => r.textContent.includes('Milk'))?.querySelector('.gro-shop')?.textContent === 'Penny');
        await page.waitForFunction(() => document.activeElement?.classList.contains('gro-name') && document.activeElement.textContent.includes('Milk'));
        await row('Milk').locator('.gro-name').click();
        await sheet.locator('input[value="product:penny-product"]:checked').waitFor();
        await sheet.locator('#gro-product-search').fill('zzz');
        await sheet.getByText('Nothing found at your shops.').waitFor();
        await sheet.getByRole('radio', {name: 'No price'}).check();
        await sheet.locator('#gro-save').click();
        await sheet.waitFor({state: 'hidden'});
        await row('Milk').locator('.gro-price[data-none]').waitFor();

        assert.deepEqual(errors, [], name + ' page errors');
        console.log(`ok ${name}`);
    } finally {
        await browser.close();
    }
}

runWithFixture(async () => {
    if (capture) fs.mkdirSync(capture, {recursive: true});
    const only = process.argv[2]; // one profile, for running them side by side
    for (const [name, engine, options] of profiles) if (!only || name.startsWith(only)) await check(name, engine, options);
});
