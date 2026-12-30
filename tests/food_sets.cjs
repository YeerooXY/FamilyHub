// Foods combined into one (30 Dec 2026, docs/plans/food/combine.png): choosing them, the one tile with its amounts, the next time,
// changing and separating it, on the four default browser profiles. A host each (PROFILE=<name>), or in turn.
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

        const tick = text => page.locator('#food-combine .food-tick', {hasText: text});
        const parts = scope => page.locator(scope + ' .food-parts li').evaluateAll(rows => rows.map(row => [row.querySelector('b').textContent, row.querySelector('.food-part-steps > span').textContent].join(' ').replace(/\u00a0/g, ' ')));
        const closed = id => page.waitForFunction(id => !document.getElementById(id)?.open, id);
        await start();
        await has('breakfast', ['Scrambled eggs', 'Toast with butter', 'Coffee with milk']);
        const before = plain(await page.locator('.food-meal:has(#food-meal-breakfast) .food-kcal').textContent());

        // ---- combining ----
        await at('food-combine-breakfast').click();
        await focused('food-combine-close');
        await fits('combine');
        await page.keyboard.press('Escape');
        await closed('food-combine');
        await focused('food-combine-breakfast');
        await page.keyboard.press('Enter');
        await focused('food-combine-close');
        await at('food-combine-save').click();
        await reads('#food-combine .gro-problem', 'Give the food a name.');
        await focused('food-combine-name');
        await tick('Coffee').click();
        await tick('Toast').click();
        await reads('#food-combine-save', 'Combine');
        await at('food-combine-save').click();
        await reads('#food-combine .gro-problem', 'Choose at least two foods.');
        await tick('Toast').press('Space');
        await reads('#food-combine-save', 'Combine 2 foods');
        assert.equal(await tick('Toast').getAttribute('aria-pressed'), 'true');
        // A name the family already has: the sheet says so and keeps what was typed.
        await at('food-combine-name').fill('Banana');
        await at('food-combine-save').click();
        await reads('#food-combine .gro-problem', 'Another food already has this name.');
        assert.equal(await at('food-combine-name').inputValue(), 'Banana');
        await at('food-combine-name').fill('Weekend eggs');
        await at('food-combine-name').press('Enter');
        await said('Weekend eggs is one food now');
        await closed('food-combine');
        await has('breakfast', ['Weekend eggs', 'Coffee with milk']);
        await page.waitForFunction(() => /^food-entry-/.test(document.activeElement?.id ?? '')).catch(async () => assert.fail(name + ' after combining the focus is on ' + await active()));
        assert.equal(plain(await page.locator('.food-meal:has(#food-meal-breakfast) .food-kcal').textContent()), before, name + ' the meal keeps its calories');
        assert.equal(await page.locator('.food-meals .food-collage img').count() >= 2, true, name + ' shows its parts');
        await fits('one tile');

        // ---- changing it in the day ----
        const whole = page.locator('.food-meals .food-tile', {hasText: 'Weekend eggs'});
        await whole.click();
        await focused('food-sheet-close');
        await fits('set sheet');
        const was = await parts('#food-sheet');
        assert.equal(was.length, 2);
        const kcal = async scope => Number(plain(await page.locator(scope + ' .food-set-sum b').textContent()).replace(/[^0-9]/g, ''));
        const full = await kcal('#food-sheet');
        for (let press = 0; press < 6; press++) await at('food-edit-1-less').click({force: true});
        await page.waitForFunction(() => document.querySelectorAll('#food-sheet .food-parts li[data-out]').length === 1);
        await at('food-edit-1-less').focus();
        await page.keyboard.press('Enter');
        await focused('food-edit-1-less');
        const less = await kcal('#food-sheet');
        assert(less < full, `${name}: ${less} is not under ${full}`);
        for (let press = 0; press < 6; press++) await at('food-edit-0-less').click({force: true});
        await reads('#food-sheet .gro-problem', 'Leave at least one food in it.');
        await at('food-save').click();
        assert.equal(await at('food-sheet').evaluate(sheet => sheet.open), true);
        await at('food-edit-0-more').click();
        await at('food-edit-0-more').click();
        await reads('#food-sheet .food-parts li:nth-child(1) .food-part-steps > span', '1 portion');
        const kept = await kcal('#food-sheet');
        await at('food-save').click();
        await closed('food-sheet');
        await page.waitForFunction(() => /^food-entry-/.test(document.activeElement?.id ?? ''));
        await whole.click();
        await focused('food-sheet-close');
        assert.equal(await kcal('#food-sheet'), kept, name + ' keeps the changed amounts');
        await page.keyboard.press('Escape');
        await closed('food-sheet');

        // ---- the next time ----
        await at('food-plus-dinner').click();
        await focused('food-add-title');
        await at('food-note').fill('weekend');
        await page.waitForFunction(() => document.querySelectorAll('.food-pick').length === 1);
        await tile('Weekend eggs').click();
        await focused('food-set-close');
        await fits('set');
        assert.deepEqual(await parts('#food-set'), was, name + ' starts from its usual amounts');
        assert.equal(await kcal('#food-set'), full);
        await page.keyboard.press('Escape');
        await closed('food-set');
        await page.waitForFunction(() => /^food-pick-/.test(document.activeElement?.id ?? ''));
        await tile('Weekend eggs').click();
        await at('food-set-part-0-more').click();
        await reads('#food-set .food-parts li:nth-child(1) .food-part-steps > span', '2 portions');
        const more = await kcal('#food-set');
        assert(more > full, `${name}: ${more} is not over ${full}`);
        // A failure keeps it in the basket; the next press sends it.
        await post('/fixture/food/fail');
        await at('food-set-add').click();
        await said('The foods could not be added');
        assert.notEqual(await active(), 'BODY', name + ' focus after a failed add');
        await post('/fixture/food/works');
        await at('food-basket-open').click();
        await focused('food-check-title');
        await fits('check');
        assert.equal(await at('food-check-0-0-more').count(), 1);
        await at('food-check-add').click();
        await focused('food-plus-dinner');
        await has('dinner', ['Weekend eggs']);
        await reads('.food-meal:has(#food-meal-dinner) .food-kcal', `${more} kcal`);

        // ---- its name and usual amounts ----
        await page.locator('.food-meal:has(#food-meal-dinner) .food-tile', {hasText: 'Weekend eggs'}).click();
        await at('food-usual').click();
        await focused('food-editor-title');
        await fits('set editor');
        await at('food-name').fill('Sunday eggs');
        await at('food-usual-0-more').click();
        await at('food-editor-save').click();
        await at('food-sum').waitFor();
        await page.waitForTimeout(300);
        assert.notEqual(await active(), 'BODY', name + ' focus after the editor');
        await has('dinner', ['Weekend eggs']);

        // ---- separate again ----
        await page.locator('.food-meal:has(#food-meal-dinner) .food-tile', {hasText: 'Weekend eggs'}).click();
        await at('food-split').click();
        await said('Weekend eggs is separate foods again');
        await has('dinner', ['Scrambled eggs', 'Toast with butter']);
        await focused('food-plus-dinner');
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
