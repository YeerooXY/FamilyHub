// Groceries (17 Dec 2026): the family list by aisle, ticking into the basket, moving an item, and a recipe's ingredients
// added for more portions, on the four default browser profiles. The fixture's list is shared, so profiles run in turn.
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

const activeId = page => page.evaluate(() => document.activeElement?.id || document.activeElement?.tagName);
const noSideways = async (page, label) => assert(await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth + 1), label + ' spills sideways');

async function check(name, engine, options) {
    const browser = await engine.launch();
    try {
        await fetch(origin + '/fixture/groceries/default', {method: 'POST'});
        const page = await fixturePage(browser, {...options, colorScheme: 'dark'});
        const errors = [];
        page.on('pageerror', error => errors.push(error.message));
        await page.request.post(origin + '/fixture/startup/default');
        await page.goto(origin);
        await page.getByRole('button', {name: /^Groceries\b/}).waitFor();
        await noSideways(page, name + ' hub');
        if (capture) await page.screenshot({path: path.join(capture, name + '-hub.png')});
        await page.getByRole('button', {name: /^Groceries\b/}).click();
        await page.locator('#gro-tab-list').click();
        const screen = page.locator('.gro-page');
        const row = text => screen.locator('.gro-item', {hasText: text});
        await row('Bananas').waitFor();
        const headings = await screen.locator('.gro-heading').allTextContents();
        assert.deepEqual(headings, ['Produce', 'Dairy and eggs', 'Bakery', 'In the basket'], name + ' aisles in shop order');
        assert.equal(await row('Bananas').locator('.gro-who').count(), 1, name + ' who added it');
        await noSideways(page, name + ' list');
        if (options.isMobile) {
            // The last row scrolls clear of the bottom row, and the bottom row is not see-through.
            await row('Eggs').scrollIntoViewIfNeeded();
            await page.locator('#content').evaluate(main => main.scrollTo(0, main.scrollHeight));
            await page.waitForTimeout(300);
            const last = await row('Eggs').boundingBox();
            const bar = await page.locator('.sidebar').boundingBox();
            assert(last.y + last.height <= bar.y + 1, name + ' last row above the bottom row');
            assert(await page.evaluate(() => { const r = document.querySelector('.sidebar').getBoundingClientRect();
                return !document.elementFromPoint(r.x + 30, r.y + r.height / 2)?.closest('.gro-page'); }), name + ' list never shows through the bottom row');
        }
        if (capture) await page.screenshot({path: path.join(capture, name + '-list.png')});

        if (options.isMobile) {
            // The sections sit in the bottom row, after the home button.
            await page.waitForTimeout(600); // past the page's entry animation; the tabs must not move with it
            const tabs = await page.locator('.gro-tabs').boundingBox();
            assert(await page.evaluate(() => { const r = document.querySelector('.gro-tabs').getBoundingClientRect();
                return !!document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2)?.closest('.gro-tabs'); }), name + ' tabs painted on top');
            const home = await page.locator('#open-hub').boundingBox();
            const height = page.viewportSize().height;
            assert(tabs.y + tabs.height <= height && tabs.y + tabs.height > height - 70, name + ' tabs on the bottom row');
            assert(tabs.x >= home.x + home.width && tabs.x + tabs.width <= page.viewportSize().width, name + ' tabs after home');
        }

        // One field adds an amount and a name; the field stays ready for the next item.
        const field = page.locator('#gro-add-field');
        await field.click();
        await page.keyboard.type('2 coffee'); // Enter at once: a quick Enter after typing must still add
        await page.keyboard.press('Enter');
        await row('coffee').waitFor();
        assert.equal(await row('coffee').locator('.gro-amount').textContent(), '2');
        assert.equal(await field.inputValue(), '');
        assert.equal(await activeId(page), 'gro-add-field', name + ' focus stays in the field');

        // The next item can be typed while the last one is still on its way.
        await page.keyboard.type('tea');
        await page.keyboard.press('Enter');
        await page.keyboard.type('3 juice');
        await row('tea').waitFor();
        await page.waitForFunction(() => document.querySelector('#gro-add-field').value === '3 juice');
        await page.keyboard.press('Enter');
        await row('juice').waitFor();

        // Ticking moves the row to the basket; focus goes to the row in its place and the page stays still.
        const bananas = row('Bananas').getByRole('checkbox');
        const tomatoesId = await row('Tomatoes').getByRole('checkbox').getAttribute('id');
        await bananas.focus();
        const before = await page.evaluate(() => scrollY);
        await page.keyboard.press('Space');
        await page.waitForFunction(() => document.querySelector('#gro-basket')?.closest('.gro-basket-heading')?.nextElementSibling?.textContent.includes('Bananas'));
        await page.waitForFunction(id => document.activeElement?.id === id, tomatoesId);
        assert.equal(await page.evaluate(() => scrollY), before, name + ' page stays still');
        assert.equal(await row('Bananas').getAttribute('data-done'), 'true');

        // A name opens the sheet; another aisle moves the item and focus returns to it.
        await row('Milk').locator('.gro-name').click();
        const sheet = page.getByRole('dialog', {name: 'Milk'});
        await sheet.waitFor();
        await sheet.locator('#gro-edit-aisle').selectOption('drinks');
        await sheet.getByRole('button', {name: 'Save'}).click();
        await sheet.waitFor({state: 'hidden'});
        await page.waitForFunction(() => [...document.querySelectorAll('.gro-heading')].some(h => h.textContent === 'Drinks'));
        assert.equal(await screen.locator('#gro-aisle-drinks + .gro-items').textContent().then(text => text.includes('Milk')), true, name + ' milk under Drinks');
        await page.waitForFunction(() => document.activeElement?.classList.contains('gro-name') && document.activeElement.textContent.includes('Milk'));

        // Clearing the basket hands focus to the add field.
        await page.locator('#gro-clear').click();
        await page.locator('#gro-basket').waitFor({state: 'detached'});
        await page.waitForFunction(() => document.activeElement?.id === 'gro-add-field');

        // A recipe for six instead of four, leaving out what is at home.
        await page.locator('#gro-tab-recipes').click();
        await screen.getByRole('button', {name: /Paprikás csirke/}).click();
        await page.waitForFunction(() => document.activeElement?.id === 'gro-recipe-title');
        await page.locator('#gro-recipe-shop').click();
        await page.waitForFunction(() => document.activeElement?.id === 'gro-buy-title');
        const tile = name => screen.locator('.gro-tile', {hasText: name});
        for (const portions of ['5 portions', '6 portions']) {
            await page.locator('#gro-portions-more').click();
            await screen.locator('.gro-stepper span', {hasText: portions}).waitFor();
        }
        assert.equal(await tile('Chicken thighs').locator('b').textContent(), '1.5 kg', name + ' scaled amount');
        for (const item of ['Paprika', 'Flour']) {
            await tile(item).click();
            await screen.locator('.gro-tile[aria-checked="true"]', {hasText: item}).waitFor({timeout: 5000});
        }
        const addButton = page.locator('#gro-recipe-add');
        await page.waitForFunction(() => document.querySelector('#gro-recipe-add').textContent.trim() === 'Add 3 items to the list');
        await noSideways(page, name + ' recipe');
        if (capture) await page.screenshot({path: path.join(capture, name + '-recipe.png')});
        await addButton.click();
        await page.waitForFunction(() => document.querySelector('#gro-recipe-add').textContent.trim() === 'Open the list');
        await page.locator('#gro-tab-list').click();
        await page.locator('#gro-add-field').waitFor(); // Blazor renders after the click; read the list, not the recipe
        await row('Chicken thighs').waitFor();
        assert.equal(await row('Chicken thighs').locator('.gro-amount').textContent(), '1.5 kg');
        assert.equal(await row('Onions').locator('.gro-amount').textContent(), '3');
        assert.equal(await row('Sour cream').locator('.gro-amount').textContent(), '300 g');
        assert.equal(await row('Paprika').count(), 0, name + ' what is at home stays off the list');

        // A new recipe asks for a name first, then opens as its page.
        await page.locator('#gro-tab-recipes').click();
        await page.locator('#gro-buy-title').waitFor(); // the section kept its page
        await page.locator('#gro-back').click();
        await page.locator('#gro-recipe-title').waitFor();
        await page.locator('#gro-back').click();
        await page.locator('#gro-recipe-new').waitFor();
        await page.locator('#gro-recipe-new').click();
        await page.waitForFunction(() => document.activeElement?.id === 'gro-editor-title');
        await page.locator('#gro-editor-save').click();
        await page.waitForFunction(() => document.activeElement?.id === 'gro-editor-name');
        assert.equal(await page.locator('#gro-editor-problem').textContent(), 'Give the recipe a name.');
        await page.locator('#gro-editor-name').fill('Palacsinta');
        await page.waitForFunction(() => document.querySelector('#gro-editor-problem').textContent === 'Add at least one ingredient.');
        await page.locator('#gro-editor-ingredients').fill('2 eggs\n3 dl milk\n200 g flour');
        if (capture) await page.screenshot({path: path.join(capture, name + '-editor.png')});
        await page.locator('#gro-editor-save').click();
        await page.waitForFunction(() => document.activeElement?.id === 'gro-recipe-title' && document.activeElement.textContent === 'Palacsinta');
        await page.locator('.gro-unused', {hasText: '3 dl milk'.replace(' ', '\u00a0')}).waitFor();
        await page.locator('#gro-back').click();
        await page.waitForFunction(() => document.activeElement?.textContent?.includes('Palacsinta'));
        await noSideways(page, name + ' recipes');
        if (capture) await page.screenshot({path: path.join(capture, name + '-recipes.png')});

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
