// The Shop screen of Groceries (27 Dec 2026): where someone shops, the shops with the list's total, aisles, shelves, the + on
// every product, search, a product's page with its nutrition, on the four default browser profiles. The fixture is shared, so
// profiles run in turn, or side by side with a host each (PROFILE=<name>). GROCERIES_CAPTURE=<folder> saves screenshots.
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
const plain = text => text.replace(/\u00a0/g, ' ').replace(/\s+/g, ' ').trim();
const set = state => fetch(origin + '/fixture/' + state, {method: 'POST'});

async function check(name, engine, options) {
    const browser = await engine.launch();
    try {
        await set('groceries/default');
        await set('place/denied');
        const page = await fixturePage(browser, {...options, colorScheme: 'dark'});
        page.setDefaultTimeout(8000);
        const errors = [];
        page.on('pageerror', error => errors.push(error.message));
        const at = id => page.locator('#' + id);
        const active = id => page.waitForFunction(id => document.activeElement?.id === id, id, {timeout: 6000})
            .catch(async () => assert.fail(`${name}: focus is on ${await page.evaluate(() => document.activeElement?.id || document.activeElement?.tagName)}, not on ${id}`));
        const shot = async part => { if (capture) { await page.waitForTimeout(600); await page.screenshot({path: path.join(capture, `${name}-${part}.png`)}); } };
        const fits = async part => assert.deepEqual(await page.evaluate(() => {
            const wrong = [], width = document.documentElement.clientWidth, content = document.getElementById('content');
            if (document.documentElement.scrollWidth > width + 1 || content.scrollWidth > content.clientWidth + 1) wrong.push('scrolls sideways');
            for (const button of document.querySelectorAll('.gro-page button, dialog[open] button')) {
                const box = button.getBoundingClientRect();
                if (box.width && !button.matches('.shelf-arrow, .dialog-heading button') && (box.width < 43.5 || box.height < 43.5)) wrong.push(`${button.id} is ${box.width | 0} x ${box.height | 0}`);
            }
            for (const text of document.querySelectorAll('.gro-store b, .gro-store strong, .gro-good-price, .gro-good-size, .gro-to > span:last-child, .gro-bar span, .gro-shelf-head h3'))
                if (text.scrollWidth > text.clientWidth + 1 && getComputedStyle(text).display !== 'inline') wrong.push('cut: ' + text.textContent.trim());
            return wrong;
        }), [], `${name} ${part}`);
        const text = async selector => plain(await page.locator(selector).innerText());

        await page.route('**/fh-art/**', route => route.fulfill({contentType: 'image/svg+xml',
            body: '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 10 10"><circle cx="5" cy="5" r="4" fill="#c64"/></svg>'}));
        await page.request.post(origin + '/fixture/startup/default');
        await page.goto(origin);
        await page.getByRole('button', {name: /^Groceries\b/}).click();

        // Before a place is known: the question itself, with the location or a town.
        await at('gro-welcome-near').click();
        await page.getByText("FamilyHub may not use this device's location.").waitFor();
        await active('gro-welcome-town');
        await fits('place');
        await shot('place');
        await at('gro-welcome-go').click();
        await active('gro-welcome-town');
        await page.keyboard.type('Nowhere');
        await page.keyboard.press('Enter');
        await page.getByText('No shop was found there.').waitFor();
        assert.equal(await at('gro-welcome-town').inputValue(), 'Nowhere', name + ' keeps what was typed');
        await set('place/here');
        await at('gro-welcome-near').click();
        await active('gro-place');
        assert.match(await text('#gro-place'), /Shops near you/);

        // The shops with their distance and what the list costs there; the nearest one is chosen.
        await page.locator('.gro-shelf').first().waitFor();
        await page.waitForFunction(() => document.querySelectorAll('.gro-store strong').length === 3);
        assert.deepEqual((await page.locator('.gro-store').allInnerTexts()).map(plain), ['Lidl 350 m 1 358 Ft', 'Spar 900 m 1 592 Ft 3 of 4 items', 'Penny 1.8 km 1 868 Ft'], name);
        assert.equal(await at('gro-store-lidl-1').getAttribute('aria-pressed'), 'true');
        assert.deepEqual((await page.locator('.gro-shelf-head h3').allInnerTexts()).map(plain), ['Usual items', 'On offer', 'Fruit', 'Vegetables', 'Dairy and eggs', 'Bakery', 'Meat and fish', 'Pantry', 'Body care']);
        assert.equal(await text('#gro-fruit-p-banana'), '350 Ft Bananas 500 g, 699 Ft/kg');
        assert.equal(await text('#gro-dairy-p-milk'), '295 Ft Fresh milk 2.8% 1 l', name + ' a litre needs no price of a litre');
        assert.match(await text('#gro-offers-p-butter'), /^989 Ft before ?1 399 Ft Butter 250 g, 3 956 Ft\/kg$/);
        assert.equal(await page.locator('#gro-dairy-p-cream .gro-pic[data-none]').count(), 1, name + ' a product without a photo');
        await fits('front');
        await shot('front');

        // + is black on white, never the accent. Quick presses count at once and go out as one or two requests.
        const more = at('gro-usual-p-banana-more');
        assert.deepEqual(await more.evaluate(node => [getComputedStyle(node).color, getComputedStyle(node.parentElement, '::before').backgroundColor]), ['rgb(0, 0, 0)', 'rgb(255, 255, 255)'], name + ' +');
        await more.evaluate(node => { node.click(); node.click(); node.click(); });
        const value = id => page.locator(`.gro-count:has(#${id}-more) .gro-count-value`);
        await value('gro-usual-p-banana').getByText('1.5 kg').waitFor();
        assert.equal(plain(await value('gro-fruit-p-banana').innerText()), '1.5 kg', name + ' both cards of a product count');
        await page.waitForFunction(() => document.querySelector('.gro-bar').textContent.includes('5 items'));
        await page.waitForTimeout(700);
        assert(await (await fetch(origin + '/fixture/groceries/counts')).json() <= 2, name + ' quick presses are sent together');
        assert.match(await text('#gro-bar'), /5 items 2 408 Ft/, name + ' the bar has the total of this shop');
        assert.equal(await page.locator('#app-control-tooltip.is-visible').count(), 0, name + ' no label over the photo');
        // By keyboard, and back to nothing: the focus stays on +.
        await at('gro-usual-p-banana-less').focus();
        for (const key of ['Enter', 'Space', 'Enter']) { await page.keyboard.press(key); await page.waitForTimeout(60); }
        await active('gro-usual-p-banana-more');
        await page.waitForFunction(() => document.querySelector('.gro-bar').textContent.includes('4 items'));

        // Another shop: its own prices and shelves. The place and the shop are kept.
        await at('gro-store-spar-1').click();
        await page.waitForFunction(() => !document.getElementById('gro-shelf-meat') && document.querySelector('#gro-store-spar-1[aria-pressed="true"]'));
        await page.reload();
        await page.getByRole('button', {name: /^Groceries\b/}).click();
        await page.locator('#gro-store-spar-1[aria-pressed="true"]').waitFor();
        await at('gro-store-penny-1').click();
        await page.locator('#gro-fruit-p-banana', {hasText: '390'}).waitFor();
        await at('gro-store-lidl-1').click();
        await at('gro-shelf-meat').waitFor();

        // An aisle: its kinds, and back to where it was opened.
        await at('gro-to-pantry').click();
        await active('gro-shelf-title');
        await page.waitForFunction(() => document.querySelectorAll('.gro-grid .gro-good').length === 16);
        await at('gro-kind-50').click();
        await page.waitForFunction(() => document.querySelectorAll('.gro-grid .gro-good').length === 8);
        assert.equal(await at('gro-kind-50').getAttribute('aria-pressed'), 'true');
        // The pointer still rests on it, as it does after a tap on Android: the chosen colour stays under the chosen text.
        await page.waitForTimeout(300);
        assert.equal(await at('gro-kind-50').evaluate(node => getComputedStyle(node).backgroundColor), await page.evaluate(() => { const probe = document.querySelector('.gro-kinds').appendChild(document.createElement('i')); probe.style.background = 'var(--fh-accent)'; const colour = getComputedStyle(probe).backgroundColor; probe.remove(); return colour; }), name + ' chosen kind');
        await fits('aisle');
        await shot('aisle');
        // The last product scrolls clear of the bar, which stays on top at the window's lower edge.
        const last = await page.evaluate(async () => {
            const content = document.getElementById('content'); content.scrollTop = 1e6;
            await new Promise(done => setTimeout(done, 200));
            const bar = document.getElementById('gro-bar').getBoundingClientRect(), card = [...document.querySelectorAll('.gro-good')].at(-1).getBoundingClientRect();
            return {clear: card.bottom <= bar.top + 1, painted: document.elementFromPoint(bar.x + bar.width / 2, bar.y + 10)?.closest('#gro-bar') !== null};
        });
        assert.deepEqual(last, {clear: true, painted: true}, name + ' the last product and the bar');
        await at('gro-back').click();
        await active('gro-to-pantry');

        // On a phone the bar keeps its place on an aisle with one product.
        await at('gro-to-care').click();
        await page.locator('.gro-grid .gro-good').waitFor();
        await page.waitForTimeout(400);
        const gap = await page.evaluate(() => document.getElementById('content').getBoundingClientRect().bottom - document.getElementById('gro-bar').getBoundingClientRect().bottom);
        assert((await at('gro-back').boundingBox()).width < 200, name + ' Back is as wide as its name');
        if (/iphone|android/.test(name)) assert(gap >= 4 && gap <= 24, `${name} the bar stands ${gap} px above the lower edge`);
        await at('gro-back').click();
        await active('gro-to-care');
        // Someone who goes to the search at once keeps it when the page has settled.
        await at('gro-to-care').click();
        await page.locator('.gro-grid .gro-good').waitFor();
        await active('gro-shelf-title');
        await page.evaluate(() => {
            new MutationObserver((_, watch) => { const field = document.getElementById('gro-goods-find'); if (field) { watch.disconnect(); field.focus(); } }).observe(document.body, {childList: true, subtree: true});
            document.getElementById('gro-back').click();
        });
        await at('gro-to-care').waitFor();
        await page.waitForTimeout(500);
        assert.equal(await page.evaluate(() => document.activeElement.id), 'gro-goods-find', name + ' the search keeps the focus');

        // A product: how many, prices at every shop, what is in 100 ml and in the pack.
        await at('gro-dairy-p-milk').click();
        await active('gro-good-title');
        await page.locator('.gro-table').nth(1).waitFor();
        assert.deepEqual((await page.locator('.gro-table').first().locator('tr').allInnerTexts()).map(plain), ['Lidl 295 Ft', 'Spar 295 Ft', 'Penny 335 Ft']);
        const food = (await page.locator('.gro-table').nth(1).locator('tr').allInnerTexts()).map(plain);
        assert.deepEqual([food[0], food[1], food.at(-1)], ['Nutrition 100 ml Pack', 'Energy 57 kcal 570 kcal', 'Salt 0.13 g 1.3 g'], name);
        assert(!food.some(line => line.startsWith('Fibre')), name + ' a value the label lacks is left out');
        await at('gro-good-more').click();
        await page.waitForFunction(() => document.querySelector('.gro-count-wide .gro-count-value')?.textContent === '1');
        await active('gro-good-more').catch(problem => { if (engine !== webkit) throw problem; });
        await fits('product');
        await shot('product');
        await at('gro-back').click();
        await active('gro-dairy-p-milk');
        await value('gro-dairy-p-milk').getByText('1').waitFor();
        await at('gro-fruit-p-banana').click();
        await page.getByText('Typical values for this food').waitFor();
        await at('gro-back').click();
        await active('gro-fruit-p-banana');
        await at('gro-care-p-soap').click();
        await page.waitForFunction(() => !document.querySelector('.gro-good-main .fh-spinner'));
        assert.equal(await page.getByText('No nutrition data').count(), 0, name + ' soap has no nutrition to miss');
        await at('gro-back').click();
        await active('gro-care-p-soap');

        // Search: typing without a pause keeps every letter, the clear button hands the focus to the field, own words go on the list.
        await at('gro-goods-find').click();
        await page.keyboard.type('spaghetti 1');
        await page.waitForFunction(() => document.querySelectorAll('.gro-grid .gro-good').length === 4);
        assert.equal(await at('gro-goods-find').inputValue(), 'spaghetti 1');
        await fits('search');
        await shot('search');
        // A food none of these shops lists: its photo, and the price of the shop it is from, on the card and on its page.
        await at('gro-goods-find').fill('serrano');
        const ham = page.locator('.gro-grid .gro-good', {hasText: 'Serrano ham'});
        await ham.waitFor();
        assert.match(await ham.innerText(), /1\s569\sFt\s*at Auchan\s*Serrano ham/, name + ' the card says whose price it is');
        await fits('another shop');
        await shot('elsewhere');
        await ham.locator('.gro-good-open').click();
        await page.locator('.gro-good-cost', {hasText: 'at Auchan'}).waitFor();
        await page.locator('.gro-table .gro-link').first().waitFor();
        await fits('another shop, page');
        await shot('elsewhere-page');
        await at('gro-back').click();
        await ham.waitFor();
        await at('gro-goods-find-clear').click();
        await active('gro-goods-find');
        await page.locator('.gro-aisles').waitFor();
        await page.keyboard.type('birthday candles');
        await page.locator('.gro-empty', {hasText: 'Nothing found at Lidl'}).waitFor();
        await at('gro-own').click();
        await active('gro-goods-find');
        await page.waitForFunction(() => document.querySelector('.gro-bar').textContent.includes('6 items'));

        // The place's sheet: a town, and back to the family's shops, which are none here.
        await at('gro-place').click();
        await active('gro-place-near');
        await page.waitForTimeout(400);
        await fits('sheet');
        assert.equal(await at('gro-place-near').evaluate(node => getComputedStyle(node).backgroundColor === getComputedStyle(document.getElementById('gro-bar')).backgroundColor), true, name + ' the main button keeps its colour with the focus');
        await shot('sheet');
        await at('gro-place-town').fill('Sampletown');
        await at('gro-place-town').press('Enter');
        await active('gro-place');
        assert.match(await text('#gro-place'), /Shops near Sampletown/);
        await page.locator('#gro-store-spar-2').waitFor();
        await at('gro-place').click();
        await active('gro-place-near');
        await page.keyboard.press('Escape');
        await active('gro-place');

        // The list: the bar opens it, a product keeps its photo, and shopping shows it too.
        await at('gro-bar').click();
        const row = page.locator('.gro-item', {hasText: 'Fresh milk 2.8% 1 l'});
        await row.locator('.gro-pic img').waitFor({state: 'attached'});
        await shot('list');
        assert.notEqual(await page.evaluate(() => document.activeElement?.tagName), 'BODY', name + ' the list takes the focus');

        // The chosen shop lists no prices any more: the server answers with another one of its chain, and it stays chosen (30 Dec 2026).
        await set('place/here');
        await page.evaluate(() => localStorage.clear());
        await page.reload();
        await page.getByRole('button', {name: /^Groceries\b/}).click();
        await at('gro-welcome-near').click();
        await at('gro-store-spar-1').click();
        await page.waitForFunction(() => document.getElementById('gro-store-spar-1')?.getAttribute('aria-pressed') === 'true');
        await set('groceries/stand-in');
        await page.reload();
        await page.getByRole('button', {name: /^Groceries\b/}).click();
        await at('gro-store-spar-2').waitFor();
        assert.equal(await at('gro-store-spar-2').getAttribute('aria-pressed'), 'true', name + ' stays at Spar');
        assert.equal(await page.locator('.gro-store').count(), 3);
        await at('gro-shelf-fruit').waitFor();
        await fits('stand-in');
        await shot('stand-in');

        // A shop read for the first time fills up while someone looks at it.
        await set('groceries/reading');
        await page.evaluate(() => localStorage.clear());
        await page.reload();
        await page.getByRole('button', {name: /^Groceries\b/}).click();
        await page.getByText("Getting Lidl's products.").waitFor();
        await page.getByText("Getting the rest of Lidl's products").waitFor({timeout: 15000});
        assert.match(await text('#gro-place'), /Your shops/);
        await at('gro-shelf-pantry').waitFor({timeout: 15000});
        assert.deepEqual(errors, [], name + ' page errors');
        console.log(`ok ${name}`);
    } finally {
        await set('place/here');
        await browser.close();
    }
}

runWithFixture(async () => {
    if (capture) fs.mkdirSync(capture, {recursive: true});
    const only = process.env.PROFILE || process.argv[2];
    for (const [name, engine, options] of profiles) if (!only || name.startsWith(only)) await check(name, engine, options);
});
