// Recipes and the week in Groceries (24 Dec 2026, docs/plans/groceries/recipes.png): the recipe book, one recipe with what is
// at home, reading a recipe from a link, recipes that are not saved yet, and the dinners of the week, on the four default
// browser profiles. The fixture is shared, so profiles run in turn; or side by side with a host each (PROFILE=<name>).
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
const capture = process.env.GROCERIES_CAPTURE; // a folder: keeps a picture of the screen where a check failed
const plain = text => text.replace(/\u00a0/g, ' ').replace(/\s+/g, ' ').trim();
const picture = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkmPm/HgAFgwJ/lZ2zPQAAAABJRU5ErkJggg==', 'base64');

async function check(name, engine, options) {
    const browser = await engine.launch();
    let page;
    try {
        await fetch(origin + '/fixture/groceries/book', {method: 'POST'});
        page = await fixturePage(browser, {...options, colorScheme: 'dark'});
        page.setDefaultTimeout(8000);
        const phone = Boolean(options.isMobile), errors = [];
        page.on('pageerror', error => errors.push(error.message));
        await page.route('**/fh-art/p?**', route => decodeURIComponent(route.request().url()).includes('9'.repeat(64)) ? route.fulfill({status: 404}) : route.fulfill({body: picture, contentType: 'image/png'}));

        const at = id => page.locator('#' + id);
        const focused = id => page.waitForFunction(id => document.activeElement?.id === id, id).catch(async () =>
            assert.fail(`${name}: focus should be on ${id}, it is on ${await page.evaluate(() => document.activeElement?.id || document.activeElement?.tagName)}`));
        const reads = (selector, text) => page.waitForFunction(([selector, text]) => (document.querySelector(selector)?.textContent ?? '').replace(/\u00a0/g, ' ').replace(/\s+/g, ' ').trim() === text, [selector, text])
            .catch(async () => assert.fail(`${name}: ${selector} should read "${text}", it reads "${plain(await page.locator(selector).first().textContent({timeout: 500}).catch(() => '(nothing)'))}"`));
        const card = title => page.locator('.gro-card', {hasText: title});
        const said = text => page.waitForFunction(text => [...document.querySelectorAll('[role="status"], .toast, #toast')].some(node => node.textContent.includes(text)), text).catch(() => assert.fail(`${name}: nothing said "${text}"`));
        // Nothing runs past the window or the page, and the last row ends above the phone's bottom row.
        const fits = async part => {
            const spill = await page.evaluate(() => {
                const wide = document.documentElement.clientWidth, main = document.getElementById('content');
                const out = [...document.querySelectorAll('.gro-page *, dialog[open] *')].filter(node => { const box = node.getBoundingClientRect(); return box.width > 1 && (box.right > wide + 1 || box.left < -1); });
                return [document.documentElement.scrollWidth - wide, main.scrollWidth - main.clientWidth, out.slice(0, 3).map(node => node.className || node.id || node.tagName)];
            });
            assert.deepEqual(spill, [0, 0, []], `${name} ${part} runs past its edge`);
        };
        const onTop = async id => assert(await at(id).evaluate(node => { const box = node.getBoundingClientRect(); return node.contains(document.elementFromPoint(box.x + box.width / 2, box.y + box.height / 2)); }), `${name} ${id} is covered by ${await at(id).evaluate(node => { const box = node.getBoundingClientRect(), top = document.elementFromPoint(box.x + box.width / 2, box.y + box.height / 2); return `${top?.id} ${top?.className} at ${box.y}`; })}`);
        const start = async () => {
            await page.goto(origin);
            await page.getByRole('button', {name: /^Groceries\b/}).click();
            await at('gro-tab-recipes').click();
            await card('Lecsó').waitFor();
        };

        // ---- the recipe book ----
        await page.request.post(origin + '/fixture/startup/default');
        await start();
        await focused('gro-tab-recipes');
        assert.deepEqual(await page.locator('.gro-card b').allTextContents(), ['Bolognai spagetti', 'Gulyásleves', 'Lecsó', 'Nagymama vasárnapi töltött káposztája füstölt tarjával és házi kenyérrel', 'Palacsinta', 'Paprikás csirke', 'Rakott krumpli'], name);
        await reads('.gro-card:has(.gro-picture img) + *, .gro-cards li:nth-child(1) .gro-card > span:last-child', '569 Ft a portion');
        await reads('.gro-cards li:nth-child(6) .gro-card > span:last-child', 'from 266 Ft a portion'); // paprika has no price
        await reads('.gro-cards li:nth-child(4) .gro-card > span:last-child', '1 portion');
        await reads('.gro-cards li:nth-child(4) .gro-picture', 'N');
        await reads('.gro-cards li:nth-child(7) .gro-picture', 'R'); // its picture does not load
        await fits('recipe book');
        if (phone) {
            await page.evaluate(() => { const main = document.getElementById('content'); main.scrollTop = main.scrollHeight; });
            const last = await card('Rakott krumpli').boundingBox(), bar = await page.locator('.sidebar').boundingBox();
            assert(last.y + last.height <= bar.y + 1, name + ' last recipe above the bottom row');
        }
        // Typing finds a recipe without its accents, and Enter goes to it.
        await at('gro-find').fill('csirke paprikas');
        await page.waitForFunction(() => document.querySelectorAll('.gro-card').length === 1);
        await page.keyboard.press('Enter');
        await page.waitForFunction(() => document.activeElement?.classList.contains('gro-card'));

        // ---- one recipe ----
        await page.keyboard.press('Enter');
        await focused('gro-recipe-title');
        await reads('.gro-dish #gro-plan-open', 'PennyCheapest of your shops958 Ft');
        await reads('#gro-recipe-add', 'Add 4 items to the list');
        assert.equal(await at('gro-have-4').getAttribute('aria-checked'), 'true', name + ' flour is at home');
        assert.equal(await page.locator('.gro-item').nth(4).locator('.gro-price').count(), 0, name + ' what is at home has no price');
        assert.equal(await page.locator('.gro-shop', {hasText: 'Penny'}).count(), 0, name + ' one shop: rows do not repeat it');
        assert.equal(await at('gro-source').getAttribute('href'), 'https://www.mindmegette.hu/paprikas-csirke');
        await fits('recipe');
        if (phone) {
            const [total, first] = [await at('gro-recipe-add').boundingBox(), await at('gro-have-0').boundingBox()];
            assert(total.y < first.y, name + ' the total comes before the ingredients');
        }
        // Quick presses count one by one.
        for (let i = 0; i < 3; i++) await at('gro-portions-more').click();
        await reads('.gro-stepper span', '7 portions');
        await reads('.gro-item .gro-amount', '1.75 kg');
        await focusOrNot(page, engine, 'gro-portions-more');
        // A tick is for the whole family and for every recipe with that ingredient.
        await at('gro-have-1').click();
        await page.locator('#gro-have-1[aria-checked="true"]').waitFor();
        await reads('#gro-recipe-add', 'Add 3 items to the list');
        await reads('.gro-dish #gro-plan-open .gro-price', '898 Ft');

        // Where to shop for this recipe, and back to the same place.
        await at('gro-plan-open').click();
        await focused('gro-plan-title');
        await reads('.gro-total[data-best]', 'Penny898 FtCheapest');
        await reads('.gro-total:last-child .gro-price[data-none]', 'No price'); // Spar has none of it
        assert.match(plain(await page.locator('.gro-plan').innerText()), /Penny Második utca 2\., 1000 Budapest Prices from 22 December/, name + ' older prices say their day');
        assert.equal(await at('gro-sort-shops').count(), 0, name + ' only the list can be sorted');
        await fits('where to shop');
        await at('gro-back').click();
        await focused('gro-plan-open');
        await reads('#gro-recipe-title', 'Paprikás csirke');

        // Adding turns the button into the way to the list; the recipe is still open afterwards.
        await at('gro-recipe-add').click();
        await reads('#gro-recipe-add', 'Open the list');
        await page.waitForTimeout(500);
        await at('gro-recipe-add').click();
        await at('gro-add-field').waitFor(); // the recipe has a row for it as well
        await page.locator('.gro-item', {hasText: 'Sour cream'}).waitFor();
        assert.equal(await page.locator('.gro-item', {hasText: 'Chicken thighs'}).locator('.gro-amount').textContent(), '1.75 kg');
        assert.equal(await page.locator('.gro-item', {hasText: 'Onions'}).count(), 0, name + ' onions are at home');
        await at('gro-tab-recipes').click();
        await at('gro-recipe-title').waitFor();
        // The phone's own Back goes one step up as well; what was typed above the recipes is still there.
        assert.equal(await (await page.request.post(origin + '/fixture/native-back')).text(), 'true');
        await page.waitForFunction(() => document.querySelector('#gro-find')?.value === 'csirke paprikas');
        await page.waitForFunction(() => document.activeElement?.classList.contains('gro-card'));
        await at('gro-find').fill('');
        await card('Lecsó').click();
        await page.locator('#gro-have-2[aria-checked="true"]').waitFor(); // onions
        await at('gro-back').click();

        // ---- a recipe from a link ----
        await at('gro-find').fill('https://www.mindmegette.hu/palacsinta.recept/');
        await at('gro-find').press('End');
        await page.keyboard.type(' '); // as a phone's keyboard does after a paste
        await focused('gro-editor-title');
        assert.equal(await at('gro-editor-name').inputValue(), 'Palacsinta alaprecept');
        assert.equal(await at('gro-editor-ingredients').inputValue(), '20 dkg liszt\n2 tojás\n3 dl tej\n2 dl szénsavas ásványvíz\n1 csipet só\n0,75 dl olaj, a sütéshez');
        await reads('#gro-source', 'mindmegette.hu');
        await fits('editor');
        await onTop('gro-editor-save');
        const save = await at('gro-editor-save').boundingBox(), edge = await page.evaluate(() => document.getElementById('content').getBoundingClientRect().bottom);
        assert(save.y + save.height <= edge && (!phone || save.y + save.height > edge - 20), name + ' Save sits on the lower edge');
        // Leaving keeps it, also after the app was closed.
        await at('gro-editor-name').fill('Palacsinta nagyinak');
        await at('gro-back').click();
        await card('Palacsinta nagyinak').locator('.gro-unsaved', {hasText: 'Not saved yet'}).waitFor();
        await page.waitForTimeout(1300);
        await start();
        await card('Palacsinta nagyinak').click();
        await focused('gro-editor-title');
        // Another picture, none, and one again.
        const choose = async () => {
            // Blazor connects the file field just after drawing it; a file set before that goes unnoticed.
            await page.waitForFunction(() => document.querySelector('#gro-editor-picture')?._blazorInputFileNextFileId !== undefined);
            await at('gro-editor-picture').setInputFiles({name: 'pancake.png', mimeType: 'image/png', buffer: picture});
        };
        await choose();
        await page.waitForFunction(() => decodeURIComponent(document.querySelector('.gro-photo img')?.src ?? '').includes('f'.repeat(64)));
        await at('gro-editor-picture-off').click();
        await page.locator('.gro-photo[data-empty]').waitFor();
        await focused('gro-editor-picture');
        await choose();
        await page.locator('.gro-photo img').waitFor();
        await at('gro-editor-save').click();
        await reads('#gro-recipe-title', 'Palacsinta nagyinak');
        await focused('gro-recipe-title');
        await at('gro-back').click();
        await card('Palacsinta nagyinak').waitFor();
        assert.equal(await page.locator('.gro-unsaved').count(), 0, name + ' a saved recipe is no draft');
        // The same link again opens the saved recipe.
        await at('gro-find').fill('https://www.mindmegette.hu/palacsinta.recept/');
        await reads('#gro-recipe-title', 'Palacsinta nagyinak');
        await said('is already in your recipes');
        await at('gro-back').click();
        // A page that gives less than a recipe says why, and the fields are ready.
        for (const [link, reason] of [['https://example.org/refused/1', 'This site does not let apps read its recipes. Go back and paste the recipe\'s text, or type it in below.'],
            ['https://example.org/empty/1', 'No ingredients were found on this page. Type them in below.'],
            ['https://example.org/gone/1', 'This page does not exist any more. Check the link, or type the recipe in below.']]) {
            await at('gro-find').fill(link);
            await reads('#gro-editor-reason', reason);
            await fits('unread page');
            await at('gro-editor-ingredients').fill('1 egg');
            await at('gro-editor-reason').waitFor({state: 'detached'});
            await at('gro-editor-discard').click();
            await reads('#gro-editor-discard', 'Press again to discard');
            await at('gro-editor-discard').click();
            await focused('gro-recipe-new');
        }
        // A pasted text is read as well, with its lines; one that gives nothing waits under Method.
        await page.waitForFunction(() => document.getAnimations().every(animation => animation.effect.getTiming().iterations === Infinity || animation.playState !== 'running'));
        const field = await at('gro-find').boundingBox(), plus = await at('gro-recipe-new').boundingBox();
        assert(Math.abs(field.height - plus.height) < 1 && Math.abs(field.y - plus.y) < 1, `${name} the field is as tall as its button: ${JSON.stringify([field, plus])}`);
        assert.equal(await page.evaluate(() => {
            const box = document.getElementById('gro-find'), style = getComputedStyle(box), pen = document.createElement('canvas').getContext('2d');
            pen.font = style.font;
            const text = pen.measureText(box.placeholder).width, room = box.clientWidth - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight);
            return text <= room ? 'fits' : `${box.placeholder} ${text} > ${room}, ${style.font}`;
        }), 'fits', name + ' the hint fits the field');
        await at('gro-find').fill('A tegnapi csirkés tészta\nfél kiló csirkemell csíkokra vágva\n2 dl tejszín, 250 g penne');
        await page.getByText('Reading the recipe...').waitFor();
        await focused('gro-editor-title');
        assert.equal(await at('gro-editor-ingredients').inputValue(), '500 g csirkemell, csíkokra vágva\n2 dl tejszín\n250 g penne');
        assert.equal(await at('gro-editor-portions').inputValue(), '3');
        await at('gro-editor-discard').click();
        await reads('#gro-editor-discard', 'Press again to discard');
        await at('gro-editor-discard').click();
        await focused('gro-recipe-new');
        for (const [text, reason] of [['Boldog új évet!\nHolnap találkozunk.', 'No recipe was found in this text. It is under Method; add the ingredients below.'],
            ['Lecsó ahogy anyu csinálja\npaprika, hagyma', 'The text could not be turned into a recipe just now. It is under Method; add the ingredients below.']]) {
            await at('gro-find').fill(text);
            await reads('#gro-editor-reason', reason);
            assert.equal(await at('gro-editor-notes').inputValue(), text);
            await fits('unread text');
            await at('gro-editor-discard').click();
            await reads('#gro-editor-discard', 'Press again to discard');
            await at('gro-editor-discard').click();
            await focused('gro-recipe-new');
        }
        // A slow page: the person goes on, and the recipe waits.
        await at('gro-find').fill('https://example.org/slow/1');
        await at('gro-tab-list').click();
        await page.locator('.gro-item', {hasText: 'Bananas'}).waitFor();
        await said('Palacsinta alaprecept waits under Recipes. Save it there.');
        await fits('message');
        assert.equal(await at('gro-editor-title').count(), 0, name + ' the list stays in front');
        await at('gro-tab-recipes').click();
        await card('Palacsinta alaprecept').click();
        await focused('gro-editor-title');
        await at('gro-editor-discard').click();
        await reads('#gro-editor-discard', 'Press again to discard');
        await at('gro-editor-discard').click();
        await focused('gro-recipe-new');
        assert.equal(await page.locator('.gro-unsaved').count(), 0);

        // ---- changing and deleting ----
        await at('gro-find').fill('Lecso kolbasszal');
        await page.getByText('No recipe with this name. Press + to add it.').waitFor();
        await page.keyboard.press('Enter');
        await focused('gro-editor-title');
        assert.equal(await at('gro-editor-name').inputValue(), 'Lecso kolbasszal');
        await at('gro-editor-save').click();
        await reads('#gro-editor-problem', 'Add at least one ingredient.');
        await focused('gro-editor-ingredients');
        await at('gro-editor-portions').fill('0');
        await reads('#gro-editor-problem', 'Portions go from 1 to 50.');
        await at('gro-editor-portions').fill('3');
        await at('gro-editor-ingredients').fill('1 kg peppers\n2 onions, finely chopped');
        await at('gro-editor-save').click();
        await reads('#gro-recipe-title', 'Lecso kolbasszal');
        await reads('.gro-item:nth-child(2) .gro-title', 'onions2, finely chopped');
        await at('gro-recipe-edit').click();
        await focused('gro-editor-title');
        await at('gro-editor-notes').fill('Stew it.');
        await at('gro-back').click();
        await focused('gro-recipe-edit');
        await reads('#gro-recipe-edit', 'Continue editing');
        await at('gro-recipe-edit').click();
        assert.equal(await at('gro-editor-notes').inputValue(), 'Stew it.');
        await at('gro-editor-save').click();
        await reads('.gro-notes', 'Stew it.');
        await focused('gro-recipe-title');
        await at('gro-recipe-delete').click();
        await reads('#gro-recipe-delete', 'Delete for everyone');
        await at('gro-recipe-delete').click();
        await focused('gro-recipe-new');
        assert.equal(await card('Lecso kolbasszal').count(), 0);

        // ---- the week ----
        await at('gro-tab-week').click();
        await page.locator('.gro-dinner', {hasText: 'Paprikás csirke'}).waitFor();
        assert.equal(await page.locator('.gro-day').count(), 7);
        assert.equal(await page.locator('.gro-dinner[data-free]').count(), 4, name + ' four free days');
        await reads('.gro-day[data-today] .gro-day-name [aria-hidden]', 'Today');
        await reads('#gro-week-add', 'Add 8 items to the list');
        await reads('#gro-plan-open .gro-lines b', 'Lidl and Penny');
        await fits('week');
        // A free day gets a dish.
        const free = await page.locator('.gro-dinner[data-free]').first().getAttribute('id');
        await at(free).click();
        await focused('gro-dinner-day');
        assert.match(await at('gro-dinner-day').textContent(), /^Dinner on \w+day$/);
        await fits('choosing a dinner');
        await at('gro-back').click();
        await focused(free);
        await at(free).click();
        await focused('gro-dinner-day');
        await at('gro-dinner-find').fill('lecs');
        await page.waitForFunction(() => document.querySelectorAll('.gro-card').length === 1);
        await card('Lecsó').click();
        await page.waitForFunction(() => document.activeElement?.classList.contains('gro-dinner') && document.activeElement.textContent.includes('Lecsó'));
        await reads('#gro-week-add', 'Add 10 items to the list'); // peppers and tomatoes; onions are at home
        // More portions, another dish instead, a second one beside it.
        const dish = title => page.locator('.gro-dinner', {hasText: title});
        await dish('Lecsó').click();
        await at('gro-dinner-sheet').and(page.locator('[open]')).waitFor();
        await focused('gro-dinner-title');
        await fits('dinner');
        for (let i = 0; i < 2; i++) await at('gro-dinner-portions-more').click();
        await page.keyboard.press('Escape');
        await at('gro-dinner-sheet').waitFor({state: 'hidden'});
        await page.waitForFunction(() => document.activeElement?.textContent.includes('Lecsó'));
        await dish('Lecsó').locator('.gro-shop', {hasText: '6 portions'}).waitFor();
        await dish('Lecsó').click();
        await at('gro-dinner-swap').click();
        await focused('gro-dinner-day');
        await card('Bolognai').click();
        await page.waitForFunction(() => document.activeElement?.classList.contains('gro-dinner') && document.activeElement.textContent.includes('Bolognai'));
        assert.equal(await dish('Lecsó').count(), 0);
        await dish('Bolognai').click();
        await at('gro-dinner-more').click();
        await focused('gro-dinner-day');
        await card('Palacsinta').first().click();
        await page.waitForFunction(() => document.querySelectorAll('.gro-dinner:not([data-free])').length === 6);
        // Removing hands the focus to the day's other dish, then to the free day.
        for (const [title, next] of [['Bolognai', 'Palacsinta'], ['Palacsinta', 'Add a dinner']]) {
            await dish(title).first().click();
            await at('gro-dinner-remove').click();
            await at('gro-dinner-sheet').waitFor({state: 'hidden'});
            await page.waitForFunction(next => document.activeElement?.classList.contains('gro-dinner') && document.activeElement.textContent.includes(next), next);
        }
        // The recipe of a dinner opens for its portions, and Back returns to the week.
        await dish('Gulyásleves').click();
        await at('gro-dinner-portions-more').click();
        await at('gro-dinner-recipe').click(); // at once: the new number goes along
        await focused('gro-recipe-title');
        await reads('.gro-stepper span', '7 portions');
        await reads('#gro-back', 'Week');
        if (phone) await at('gro-back').click();
        else await at('header-back').click(); // the header's arrow
        await page.waitForFunction(() => document.activeElement?.classList.contains('gro-dinner') && document.activeElement.textContent.includes('Gulyásleves'));
        await at('gro-week-add').click();
        await reads('#gro-week-add', 'Open the list');
        await page.waitForTimeout(500);
        await at('gro-week-add').click();
        await page.locator('.gro-item', {hasText: 'Smoked sausage'}).waitFor();

        assert.deepEqual(errors, [], name + ' page errors');
        console.log(`ok ${name}`);
    } catch (error) {
        if (capture && page) await page.screenshot({path: path.join(capture, name + '-failed.png')}).catch(() => {});
        throw error;
    } finally {
        await browser.close();
    }
}

// WebKit does not focus a clicked button, so only Chromium keeps the focus on it.
async function focusOrNot(page, engine, id) {
    if (engine === chromium) await page.waitForFunction(id => document.activeElement?.id === id, id);
}

runWithFixture(async () => {
    const only = process.env.PROFILE || process.argv[2];
    for (const [name, engine, options] of profiles) if (!only || name.startsWith(only)) await check(name, engine, options);
});
