// The family's week of meals (29 Dec 2026, docs/plans/food/week): filling it, changing a meal, what to buy, the way to the shopping
// list, and what happens when the server is slow or fails, on the four default browser profiles. The fixture is shared, so profiles
// run in turn; or side by side with a host each (PROFILE=<name>).
const assert = require('node:assert/strict');
const path = require('node:path');
const root = path.resolve(__dirname, '..');
const {chromium, webkit, devices} = require(require.resolve('playwright', {paths: [root, path.resolve(root, '../agent-dock')]}));
const {origin, runWithFixture, fixturePage} = require('./music_popup_unification.cjs');

const profiles = [
    ['windows-chromium-1280', chromium, {viewport: {width: 1280, height: 720}}],
    ['mac-webkit-1280', webkit, {viewport: {width: 1280, height: 800}, deviceScaleFactor: 2}],
    ['android-chrome-360', chromium, {...devices['Pixel 7'], viewport: {width: 360, height: 740}}],
    ['iphone-safari-13', webkit, devices['iPhone 13']],
];
const capture = process.env.FOOD_CAPTURE; // a folder: keeps a picture of the screen where a check failed
const plain = text => (text ?? '').replace(/\u00a0/g, ' ').replace(/\s+/g, ' ').trim();
const post = route => fetch(origin + route, {method: 'POST'});

async function check(name, engine, options) {
    const browser = await engine.launch();
    let page;
    try {
        for (const route of ['/fixture/fitness/reset', '/fixture/fitness/seed/new', '/fixture/groceries/book', '/fixture/food/day', '/fixture/plan/empty', '/fixture/startup/default']) await post(route);
        page = await fixturePage(browser, {...options, colorScheme: 'dark'});
        page.setDefaultTimeout(8000);
        const phone = Boolean(options.isMobile), errors = [];
        page.on('pageerror', error => errors.push(error.message));

        const at = id => page.locator('#' + id);
        const active = () => page.evaluate(() => document.activeElement?.id || document.activeElement?.tagName);
        const focused = id => page.waitForFunction(id => document.activeElement?.id === id, id).catch(async () => assert.fail(`${name}: focus should be on ${id}, it is on ${await active()}`));
        const until = async (what, wanted, read) => {
            let now;
            for (let tries = 0; tries < 60; tries++) {
                now = await read();
                if (JSON.stringify(now) === JSON.stringify(wanted)) return;
                await page.waitForTimeout(100);
            }
            assert.deepEqual(now, wanted, `${name} ${what}`);
        };
        const reads = (selector, text) => until(selector, text, async () => plain(await page.locator(selector).first().textContent({timeout: 300}).catch(() => '')));
        const dishes = wanted => until('dishes', wanted, () => page.locator('.food-dish:not(.food-dish-free) b').allTextContents());
        const card = place => page.locator('.food-dish:not(.food-dish-free)').nth(place);
        const fits = async part => {
            await page.waitForTimeout(350);
            const spill = await page.evaluate(() => {
                const wide = document.documentElement.clientWidth, main = document.getElementById('content');
                const out = [...document.querySelectorAll('.food-page *, dialog[open] *')].filter(node => { const box = node.getBoundingClientRect(); return box.width > 1 && (box.right > wide + 1 || box.left < -1); });
                return [document.documentElement.scrollWidth - wide, main.scrollWidth - main.clientWidth, out.slice(0, 3).map(node => node.className || node.id || node.tagName)];
            });
            assert.deepEqual(spill, [0, 0, []], `${name} ${part} runs past its edge`);
            if (!phone) return;
            const small = await page.evaluate(() => [...document.querySelectorAll('.food-page button, .food-page input:not([type=checkbox]), dialog[open] button')].filter(node => node.offsetWidth)
                .filter(node => { const box = node.getBoundingClientRect(); return box.height < 43.5 || box.width < 43.5; }).map(node => node.id || node.className).slice(0, 4));
            assert.deepEqual(small, [], `${name} ${part} has small targets`);
        };

        await page.goto(origin);
        await page.locator('.hub-food').waitFor({timeout: 15000});
        await page.waitForTimeout(700);
        await page.locator('.hub-food').click();
        await at('food-tab-week').click();

        // ---- an empty week is filled ----
        await reads('#food-week-title', 'This week');
        await fits('empty week');
        await at('food-refill').click();
        await focused('food-fill-title');
        for (const meal of ['breakfast', 'lunch', 'dinner']) await at('food-fill-' + meal).click();
        await at('food-fill-start').click();
        await reads('.gro-problem', 'Choose at least one meal.');
        for (const meal of ['breakfast', 'lunch', 'dinner']) await at('food-fill-' + meal).click();
        await at('food-people-less').click();
        await reads('.food-line .gro-stepper span', '3');
        await at('food-again').and(page.locator(':checked')).waitFor();
        await at('food-out-pork').click(); // the sausage in Rakott krumpli
        await at('food-out-word').fill('Beef');
        await page.keyboard.press('Enter');
        await until('typed word', 'true', () => at('food-out-beef').getAttribute('aria-pressed'));
        await at('food-out-beef').click();
        await fits('filling');
        await at('food-fill-start').click();
        await focused('food-week-title');
        await at('food-day-1').click();
        await dishes(['Palacsinta', 'Paprikás csirke', 'Bolognai spagetti']);
        assert.match(plain(await card(1).textContent()), /cooked on \w+day$/, name + ' dinner again for lunch');
        await fits('a day');
        assert.equal(await page.evaluate(() => { const main = document.getElementById('content'); return main.scrollHeight - main.clientHeight; }), 0, name + ' three meals fit the window');

        // ---- another dish: the arrows, a suggestion, one from the book ----
        await card(2).locator('.food-swap').click();
        await dishes(['Palacsinta', 'Paprikás csirke', 'Lecsó']);
        await at('food-day-2').click();
        await dishes(['Palacsinta', 'Lecsó', 'Lecsó']); // the lunch went along
        await at('food-day-1').click();
        await card(2).locator('.food-dish-open').click();
        await at('food-dish-sheet').and(page.locator('[open]')).waitFor();
        await focused('food-dish-close');
        await at('food-idea-0').waitFor();
        await fits('meal');
        for (let i = 0; i < 2; i++) await at('food-portions-more').click();
        await page.keyboard.press('Escape');
        await at('food-dish-sheet').waitFor({state: 'hidden'});
        const kept = await card(2).locator('.food-dish-open').getAttribute('id');
        await focused(kept);
        await page.waitForTimeout(600);
        await page.keyboard.press('Enter');
        await reads('#food-dish-sheet .gro-stepper span', '5 portions');
        await at('food-dish-recipe').click();
        await focused('food-dish-name');
        await reads('.food-cook-line b', '8 portions'); // five now and three for the next day's lunch
        await fits('cooking');
        await at('food-back').click();
        await focused(kept);
        await card(2).locator('.food-dish-open').click();
        await at('food-idea-0').click();
        await at('food-dish-sheet').waitFor({state: 'hidden'});
        await focused(kept);
        await until('another dish', true, async () => await card(2).locator('b').textContent() !== 'Lecsó');
        await card(2).locator('.food-dish-open').click();
        await at('food-idea-all').click();
        await focused('food-pick-title');
        assert.match(await at('food-pick-title').textContent(), /^\w+day, dinner$/);
        await fits('all recipes');
        await at('food-dish-find').fill('guly');
        await until('found', 1, () => page.locator('.food-pick').count());
        await page.locator('.food-pick .food-tile').click();
        await focused(kept);
        await dishes(['Palacsinta', 'Paprikás csirke', 'Gulyásleves']);
        // A second dish, and removing both.
        await card(2).locator('.food-dish-open').click();
        await at('food-dish-more').click();
        await focused('food-pick-title');
        await page.locator('.food-pick .food-tile', {hasText: 'Lecsó'}).click();
        await dishes(['Palacsinta', 'Paprikás csirke', 'Gulyásleves', 'Lecsó']);
        for (const next of [kept, 'food-free-dinner']) {
            await card(next === kept ? 3 : 2).locator('.food-dish-open').click();
            await at('food-dish-remove').click();
            await at('food-dish-sheet').waitFor({state: 'hidden'});
            await focused(next);
        }
        await at('food-free-dinner').click();
        await focused('food-pick-title');
        await page.locator('.food-pick .food-tile', {hasText: 'Bolognai'}).click();
        await dishes(['Palacsinta', 'Paprikás csirke', 'Bolognai spagetti']);

        // ---- slow and failing answers ----
        await post('/fixture/plan/slow');
        const swap = card(0).locator('.food-swap');
        await card(2).locator('.food-swap').click();
        await page.locator('.food-dish[data-busy] .fh-spinner').waitFor();
        await dishes(['Palacsinta', 'Paprikás csirke', 'Lecsó']);
        await post('/fixture/plan/fail');
        await card(2).locator('.food-swap').click();
        await reads('#gro-error', 'The week could not be changed. Try again.');
        await dishes(['Palacsinta', 'Paprikás csirke', 'Lecsó']);
        await post('/fixture/plan/works');
        await swap.click(); // the only breakfast there is
        await until('no other dish', true, async () => (await at('gro-error').textContent()).includes('There is no other dish for this meal.'));

        // ---- the planned dish comes first in the diary ----
        await at('food-tab-day').click();
        await at('food-later').click();
        await at('food-plus-breakfast').click();
        await focused('food-add-title');
        await reads('.gro-heading', 'Planned');
        await page.locator('.food-pick .food-tile', {hasText: 'Palacsinta'}).click();
        await page.locator('.food-pick[data-picked]').first().waitFor();
        await page.waitForFunction(() => document.activeElement?.id.startsWith('food-pick-'));
        await at('food-back').click();
        await at('food-tab-week').click();

        // ---- what to buy ----
        await at('food-needs').click();
        await focused('food-needs-title');
        await page.locator('.food-need').first().waitFor();
        await fits('what you need');
        assert.ok(await page.locator('.food-need .gro-price:not([data-none])').count() > 3, name + ' prices');
        await until('flour is at home', 1, () => page.locator('.food-need[data-done]', {hasText: 'Flour'}).count());
        const before = plain(await at('food-needs-add').textContent()), onions = page.locator('.food-need', {hasText: 'Onions'}).locator('.gro-check');
        const place = await page.locator('.food-need').evaluateAll(rows => rows.findIndex(row => row.textContent.includes('Onions')));
        await onions.click();
        await until('ticked', 'true', () => onions.getAttribute('aria-checked'));
        await until('one less to buy', `Add ${Number(before.match(/\d+/)[0]) - 1} items to the list`, async () => plain(await at('food-needs-add').textContent()));
        assert.equal(await page.locator('.food-need').evaluateAll(rows => rows.findIndex(row => row.textContent.includes('Onions'))), place, name + ' a ticked row stays');
        const covered = await page.evaluate(() => { const box = document.getElementById('food-needs-add').getBoundingClientRect(); return document.elementFromPoint(box.x + box.width / 2, box.y + box.height / 2)?.id; });
        assert.equal(covered, 'food-needs-add', name + ' the button is on top');
        await at('food-needs-add').click();
        await reads('#food-needs-add', 'Open the shopping list');
        await page.waitForTimeout(500);
        await at('food-needs-add').click();
        await until('the list', 'true', () => at('gro-tab-list').getAttribute('aria-pressed'));
        await page.locator('.gro-item', {hasText: 'Minced beef'}).waitFor();
        assert.equal(await at('gro-tab-week').count(), 0, name + ' the week is in Food');

        assert.deepEqual(errors, [], name + ' page errors');
        console.log(`PASS ${name}`);
    } catch (error) {
        if (capture && page) await page.screenshot({path: path.join(capture, name + '-failed.png')}).catch(() => {});
        throw error;
    } finally {
        await browser.close();
    }
}

runWithFixture(async () => {
    const only = process.env.PROFILE || process.argv[2];
    for (const [name, engine, options] of profiles) if (!only || name.startsWith(only)) await check(name, engine, options);
});
