// The food diary (29 Dec 2026, docs/plans/food): a day by meals, filling a meal from what is usual, from a place or from typed words,
// corrections, plans, the month, and what happens when the server is slow, fails or has nothing, on the four default browser
// profiles. The fixture is shared, so profiles run in turn; or side by side with a host each (PROFILE=<name>).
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
        for (const route of ['/fixture/fitness/reset', '/fixture/fitness/seed/new', '/fixture/groceries/book', '/fixture/food/day', '/fixture/startup/default']) await post(route);
        page = await fixturePage(browser, {...options, colorScheme: 'dark'});
        page.setDefaultTimeout(8000);
        const phone = Boolean(options.isMobile), errors = [];
        page.on('pageerror', error => errors.push(error.message));

        const at = id => page.locator('#' + id);
        const active = () => page.evaluate(() => document.activeElement?.id || document.activeElement?.tagName);
        const focused = id => page.waitForFunction(id => document.activeElement?.id === id, id).catch(async () => assert.fail(`${name}: focus should be on ${id}, it is on ${await active()}`));
        const reads = async (selector, text) => {
            for (let tries = 0; tries < 60; tries++) {
                if (plain(await page.locator(selector).first().textContent({timeout: 300}).catch(() => '')) === text) return;
                await page.waitForTimeout(100);
            }
            assert.fail(`${name}: ${selector} should read "${text}", it reads "${plain(await page.locator(selector).first().textContent({timeout: 300}).catch(() => '(nothing)'))}"`);
        };
        const said = text => page.waitForFunction(text => [...document.querySelectorAll('[role="status"], [role="alert"], .toast, #toast')].some(node => node.textContent.includes(text)), text).catch(() => assert.fail(`${name}: nothing said "${text}"`));
        const names = meal => page.locator(`.food-meal:has(#food-meal-${meal}) .food-name`).allTextContents();
        const has = async (meal, wanted) => {
            for (let tries = 0; tries < 50 && (await names(meal)).join() !== wanted.join(); tries++) await page.waitForTimeout(100);
            assert.deepEqual(await names(meal), wanted, `${name} ${meal}`);
        };
        const written = async meal => (await (await fetch(origin + '/fixture/food/entries')).json()).filter(entry => entry.meal === meal && entry.day === today).map(entry => `${entry.name} ${entry.amount}`);
        const now = new Date(), today = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
        const tile = text => page.locator('.food-pick .food-tile', {hasText: text});
        // Nothing runs past the window, and what is pressed is at least 44 px on a phone.
        const fits = async part => {
            await page.waitForTimeout(350);
            const spill = await page.evaluate(() => {
                const wide = document.documentElement.clientWidth, main = document.getElementById('content');
                const out = [...document.querySelectorAll('.food-page *, dialog[open] *')].filter(node => { const box = node.getBoundingClientRect(); return box.width > 1 && (box.right > wide + 1 || box.left < -1) && !node.closest('.food-brands'); });
                return [document.documentElement.scrollWidth - wide, main.scrollWidth - main.clientWidth, out.slice(0, 3).map(node => node.className || node.id || node.tagName)];
            });
            assert.deepEqual(spill, [0, 0, []], `${name} ${part} runs past its edge`);
            if (!phone) return;
            const small = await page.evaluate(() => [...document.querySelectorAll('.food-page button, .food-page input, .food-page select, .food-page textarea, dialog[open] button')].filter(node => node.offsetWidth).filter(node => {
                const box = node.getBoundingClientRect(), after = getComputedStyle(node, '::after'), more = after.content !== 'none' && after.position === 'absolute' ? -Math.min(0, parseFloat(after.top) || 0) * 2 : 0;
                return Math.min(box.width, box.height) + more < 43.5;
            }).map(node => node.id || node.className || node.textContent));
            assert.deepEqual(small, [], `${name} ${part} has small targets`);
        };
        const start = async () => {
            await page.goto(origin);
            await page.locator('.hub-food').click();
            await at('food-day-title').waitFor();
        };

        // ---- the day ----
        await start();
        await focused('view-title');
        await page.waitForFunction(() => document.querySelector('#food-sum')?.textContent.includes('of 2,010 kcal'));
        const sum = plain(await at('food-sum').textContent());
        for (const part of ['1,660', '109 of 140 g', '152 of 210 g', '68 of 65 g']) assert(sum.includes(part), `${name}: ${sum}`);
        await has('breakfast', ['Scrambled eggs', 'Toast with butter', 'Coffee with milk']);
        await fits('day');
        if (phone) {
            await page.evaluate(() => { const main = document.getElementById('content'); main.scrollTop = main.scrollHeight; });
            const last = await at('food-plus-extras').boundingBox(), bar = await page.locator('.sidebar').boundingBox();
            assert(last.y + last.height <= bar.y + 1, name + ' last meal above the bottom row');
        }
        // The arrows keep the focus, and several quick presses land on the last day.
        await at('food-earlier').focus();
        for (let press = 0; press < 3; press++) await page.keyboard.press('Enter');
        await page.waitForFunction(() => document.querySelector('#food-day-title small').textContent !== 'Today');
        await focused('food-earlier');
        for (let press = 0; press < 3; press++) await at('food-later').click();
        await reads('#food-day-title small', 'Today');
        // All nutrients, and Back returns to what was pressed.
        await at('food-sum').click();
        await focused('food-nutrients-title');
        await fits('nutrients');
        await at('food-back').click();
        await focused('food-sum');

        // ---- something already eaten ----
        const eggs = page.locator('.food-meals .food-tile', {hasText: 'Scrambled eggs'});
        await eggs.click();
        await focused('food-sheet-close');
        await fits('sheet');
        await at('food-edit-large').click();
        await reads('.food-facts b', '315 kcal');
        await at('food-move-lunch').click();
        await at('food-save').click();
        await has('lunch', ['Scrambled eggs', 'Chicken soup', 'Spaghetti bolognese']);
        await page.waitForFunction(() => /^food-entry-/.test(document.activeElement?.id ?? ''), null, {timeout: 3000}).catch(async () => assert.fail(name + ' after a move the focus is on ' + await active()));
        assert((await written('lunch')).includes('Scrambled eggs 1.5'));
        await eggs.click(); await focused('food-sheet-close');
        await page.keyboard.press('Escape');
        await page.waitForFunction(() => !document.querySelector('#food-sheet').open);
        await page.waitForFunction(() => /^food-entry-/.test(document.activeElement?.id ?? ''));
        await eggs.click();
        await at('food-remove').click();
        await has('lunch', ['Chicken soup', 'Spaghetti bolognese']);
        await focused('food-plus-lunch');
        // Correcting the values of something eaten changes that entry too.
        await page.locator('.food-meals .food-tile', {hasText: 'Coffee'}).click();
        await at('food-correct').click();
        await focused('food-editor-title');
        await fits('editor');
        await at('food-value-kcal').fill('90');
        await at('food-editor-save').click();
        await at('food-sum').waitFor();
        await reads('.food-meal:has(#food-meal-breakfast) .food-kcal', '330 kcal');

        // ---- a meal from what is usual ----
        await at('food-plus-dinner').click();
        await focused('food-add-title');
        assert.deepEqual((await page.locator('.food-grid').first().locator('.food-name').allTextContents()), ['Chicken paprikash with nokedli', 'Banana', 'Coffee with milk', 'Spaghetti bolognese'], name);
        await fits('add');
        for (let press = 0; press < 3; press++) await tile('Banana').click({delay: 0});
        await reads('#food-basket-open', '1 food321 kcal');
        const banana = page.locator('.food-pick', {hasText: 'Banana'});
        await reads('.food-pick[data-picked] .food-count', '3');
        for (let press = 0; press < 3; press++) await banana.locator('.food-fewer').click();
        await page.waitForFunction(() => /^food-pick-/.test(document.activeElement?.id ?? ''));
        assert.equal(await at('food-basket-open').count(), 0, name);
        // Typing finds what the family has, without accents and capitals.
        await at('food-note').fill('BANAN');
        await page.waitForFunction(() => document.querySelectorAll('.food-pick').length === 1);
        await tile('Banana').click();
        await at('food-note').fill('');

        // ---- a place ----
        await at('food-place-fastfood').click();
        await focused('food-place-title');
        await page.locator('.food-brands button', {hasText: 'KFC'}).click();
        await page.waitForFunction(() => document.querySelectorAll('.food-pick').length === 4);
        await tile('Zinger').click();
        await fits('place');
        // A new food: what is missing is named and gets the focus; a saved one is picked at once.
        await at('food-new').click();
        await focused('food-editor-title');
        assert.equal(await at('food-brand').inputValue(), 'KFC');
        await at('food-editor-save').click();
        await said('Give the food a name');
        await focused('food-name');
        await at('food-name').fill('Coleslaw');
        for (const [id, value] of [['kcal', '150'], ['protein', '1'], ['carbs', '12,5'], ['fat', '11']]) await at('food-value-' + id).fill(value);
        await at('food-editor-save').click();
        await reads('#food-basket-open', '3 foods747 kcal');
        await at('food-back').click();
        await focused('food-place-fastfood');
        await at('food-basket-open').click();
        await focused('food-check-title');
        await at('food-check-1-more').click();
        await reads('.food-check:nth-child(2) .food-check-end b', 'about 980 kcal');
        await at('food-check-1-amount').fill('1,5');
        await reads('.food-check:nth-child(2) .food-check-end b', 'about 735 kcal');
        await at('food-drop-2').click();
        await focused('food-drop-1');
        await fits('check');
        // A slow answer and hurried presses write everything down once.
        await post('/fixture/food/slow');
        await at('food-check-add').click();
        await at('food-check-add').click({force: true, timeout: 1000}).catch(() => {});
        await at('food-plus-dinner').waitFor();
        await post('/fixture/food/works');
        await focused('food-plus-dinner');
        await has('dinner', ['Banana', 'Zinger']);
        assert.deepEqual(await written('dinner'), ['Banana 1', 'Zinger 1.5']);

        // ---- typed words ----
        await at('food-plus-snack').click();
        await at('food-note').fill('offline');
        await at('food-look-up').click();
        await said('The lookup does not answer now');
        assert.notEqual(await active(), 'BODY', name + ' focus after a failed lookup');
        assert.equal(await at('food-note').inputValue(), 'offline', name + ' keeps the words');
        await at('food-note').fill('hello');
        await page.keyboard.press('Enter');
        await said('No food was found');
        await at('food-note').fill('4.8 l cinema city butter popcorn, 1 l sprite zero, odd');
        await at('food-look-up').click();
        await focused('food-check-title');
        await reads('.gro-note', 'One food could not be read. Go back to add it.');
        assert.equal(await page.locator('.food-check').count(), 3);
        await at('food-correct-0').click();
        await at('food-value-kcal').fill('900');
        await at('food-editor-save').click();
        await reads('.food-check:nth-child(1) .food-check-end b', '900 kcal');
        // A failure keeps the list, and the next press sends it.
        await post('/fixture/food/fail');
        await at('food-check-add').click();
        await said('The foods could not be added');
        assert.equal(await page.locator('.food-check').count(), 3);
        await post('/fixture/food/works');
        await at('food-check-add').click();
        await has('snack', ['Protein shake with milk', 'Butter popcorn, large', 'Sprite Zero', "Grandma's soup"]);
        assert.equal((await written('snack')).length, 4);
        // What the family already has keeps its own values: the fixture answers 999 kcal for the Zinger.
        await at('food-plus-extras').click();
        await at('food-note').fill('KFC, 1 zinger, 3 strips and a sauce');
        await page.keyboard.press('Enter');
        await focused('food-check-title');
        await reads('.food-check:nth-child(1) .food-check-end b', 'about 490 kcal');
        await reads('.food-check:nth-child(2) .food-check-end b', 'about 285 kcal');
        for (let left = 3; left > 0; left--) await at('food-drop-0').click();
        await focused('food-note');
        // A recipe of the family's is worked out at the first press.
        await at('food-place-recipes').click();
        await fits('recipes');
        await tile('Lecsó').click();
        await reads('#food-basket-open', '1 food260 kcal');
        await page.waitForFunction(() => /^food-pick-/.test(document.activeElement?.id ?? ''));
        await at('food-back').click();
        // Deleting asks once, on the same button.
        await at('food-place-sweets').click();
        await tile('Chocolate cake').click();
        await at('food-basket-open').click();
        await at('food-correct-1').click();
        await at('food-delete').click();
        await reads('#food-delete', 'Delete for the whole family?');
        await focused('food-delete').catch(problem => { if (!options.isMobile && engine !== webkit) throw problem; });
        await at('food-delete').click();
        await said('Chocolate cake deleted');
        assert.notEqual(await active(), 'BODY', name + ' focus after deleting a food');

        // ---- a plan for tomorrow ----
        await at('food-tab-day').click();
        await at('food-later').click();
        await page.waitForFunction(() => document.querySelector('#food-day-title small').textContent !== 'Today');
        await at('food-plus-lunch').click();
        await tile('Chicken soup').click();
        await at('food-basket-add').click();
        await has('lunch', ['Chicken soup']);
        assert((await (await fetch(origin + '/fixture/food/entries')).json()).some(entry => entry.planned && entry.name === 'Chicken soup'), name + ' plans');

        for (let press = 0; press < 14; press++) await at('food-later').click();
        await said('You can plan two weeks ahead');

        // ---- the month ----
        await at('food-tab-day').click();
        await reads('#food-day-title small', 'Today');
        await at('food-tab-month').click();
        await page.locator('.food-averages').waitFor();
        await fits('month');
        await at('food-month-earlier').click();
        await page.waitForFunction(() => document.querySelectorAll('.food-calendar [data-letter]').length > 5);
        await at('food-date-5').click();
        await page.waitForFunction(() => document.querySelector('#food-date-5').getAttribute('aria-pressed') === 'true');
        const day = plain(await at('food-chosen-title').textContent());
        await at('food-open-day').click();
        await focused('food-day-title');
        assert(day.startsWith(plain(await page.locator('#food-day-title span').textContent())), name + ' opens the chosen day');
        await at('food-tab-month').click();
        await page.waitForFunction(() => document.querySelectorAll('.food-calendar [data-letter]').length > 5);
        await at('food-tab-month').click();
        await reads('#food-month-title span', now.toLocaleString('en-GB', {month: 'long'}));
        await at('food-month-later').click();
        await said('Later months have no days yet');

        // ---- the richest day, an empty one, no goal, and no server ----
        await post('/fixture/food/rich');
        await start();
        await page.waitForFunction(() => document.querySelectorAll('.food-meals .food-tile').length === 12);
        await fits('rich day');
        assert.equal(await page.locator('.food-ring[data-over]').count(), 1, name + ' far over the goal');
        await post('/fixture/food/empty');
        await post('/fixture/fitness/reset');
        await start();
        await at('food-set-target').waitFor();
        await fits('empty day');
        assert.equal(await page.locator('.food-meals .food-tile').count(), 0);
        await at('food-tab-month').click();
        await reads('#food-open-day', 'Nothing written down. Add foods');
        await fits('empty month');
        await at('food-tab-day').click();
        await at('food-set-target').click();
        await page.waitForFunction(() => document.querySelector('.workspace')?.dataset.appView === 'Fitness');
        await post('/fixture/food/fail');
        await start();
        await said('Your food diary needs the server.');
        await post('/fixture/food/works');
        await page.getByRole('button', {name: 'Retry food diary'}).click();
        await at('food-plus-dinner').waitFor();
        await page.waitForTimeout(300);
        assert.notEqual(await active(), 'BODY', name + ' focus after the retry');
        assert.deepEqual(errors, [], name);
        console.log(name + ' PASS');
    } catch (problem) {
        if (capture && page) await page.screenshot({path: path.join(capture, name + '.png')}).catch(() => {});
        throw problem;
    } finally { await browser.close(); }
}

runWithFixture(async () => {
    for (const [name, engine, options] of profiles) if (!process.env.PROFILE || process.env.PROFILE === name) await check(name, engine, options);
}).then(() => process.exit(0), error => { console.error(error); process.exit(1); });
