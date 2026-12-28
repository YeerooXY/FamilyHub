// Groceries is white on dark (owner, 27 Dec 2026): no page or window of it shows the theme's blue, the chosen shop is
// white with dark text, and every button looks different while it has the keyboard's focus, without any movement.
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
    ['android-chrome-360', chromium, {...devices['Pixel 7'], viewport: {width: 360, height: 760}}],
    ['iphone-safari-13', webkit, devices['iPhone 13']],
];

// Anything clearly blue, leaving out pictures and the people's own colours.
const blue = () => {
    const left = '.gro-pic, .gro-picture, .profile-avatar, .profile-image, [class*="avatar"], [class*="who"]';
    const numbers = text => [...text.matchAll(/(rgba?|color)\(([^)]*)\)/g)].map(([, kind, inside]) => {
        const [r, g, b, a = 1] = inside.replace('srgb', '').trim().split(/[\s,/]+/).map(Number);
        const by = kind === 'color' ? 255 : 1;
        return {r: r * by, g: g * by, b: b * by, a};
    });
    const found = new Set();
    for (const scope of document.querySelectorAll('.gro-page, .gro-tabs, dialog[open], #grocery-ask'))
        for (const node of [scope, ...scope.querySelectorAll('*')]) {
            if (node.closest(left) || !node.getClientRects().length) continue;
            for (const pseudo of [null, '::before', '::after']) {
                const style = getComputedStyle(node, pseudo);
                if (pseudo && style.content === 'none') continue;
                for (const part of ['color', 'backgroundColor', 'backgroundImage', 'borderTopColor', 'boxShadow'])
                    if (!(part === 'borderTopColor' && style.borderTopWidth === '0px') && numbers(style[part]).some(c => c.a > .04 && c.b > c.r + 24 && c.b >= c.g))
                        found.add(`${node.tagName}#${node.id}.${node.className?.baseVal ?? node.className}${pseudo ?? ''} ${part} ${style[part]}`);
            }
        }
    return [...found].slice(0, 6);
};
// Every button that looks the same with and without the focus.
const unmarked = async () => {
    const scope = document.querySelector('dialog[open]') ?? document.querySelector('.gro-page');
    const look = node => [node, ...node.querySelectorAll('*')].concat(node.closest('.gro-count, .gro-option') ?? []).flatMap(part => [null, '::before'].map(pseudo => {
        const style = getComputedStyle(part, pseudo); return [style.color, style.backgroundColor, style.boxShadow, style.filter].join(); })).join('|');
    const silent = [];
    const nodes = [...scope.querySelectorAll('button, a[href]')].filter(node => node.getClientRects().length && node.getAttribute('aria-disabled') !== 'true');
    // The focus always comes from another control, as with Tab: Safari marks it only then.
    for (const [index, node] of nodes.entries()) {
        nodes.at(index - 1).focus({preventScroll: true});
        await new Promise(requestAnimationFrame);
        const before = look(node);
        node.focus({preventScroll: true});
        await new Promise(requestAnimationFrame);
        if (document.activeElement === node && look(node) === before) silent.push(node.id || node.className || node.textContent.trim());
    }
    return [...new Set(silent)];
};

async function check(name, engine, options) {
    const browser = await engine.launch();
    try {
        await fetch(origin + '/fixture/groceries/asked', {method: 'POST'});
        const page = await fixturePage(browser, {...options, colorScheme: 'dark', reducedMotion: 'reduce'});
        page.setDefaultTimeout(15000);
        const at = id => page.locator('#' + id);
        const wrong = [];
        const see = async label => {
            await page.waitForTimeout(350);
            if (capture) await page.screenshot({path: path.join(capture, `${name}-${label}.png`)});
            for (const entry of await page.evaluate(blue)) wrong.push(`${label}: blue ${entry}`);
            await page.keyboard.press('Tab');
            for (const entry of await page.evaluate(unmarked)) wrong.push(`${label}: no focus mark on ${entry}`);
            await page.keyboard.press('Shift+Tab');
            for (const entry of await page.evaluate(blue)) wrong.push(`${label} with the focus: blue ${entry}`);
        };
        await page.request.post(origin + '/fixture/startup/default');
        await page.goto(origin);
        await at('grocery-ask').waitFor();
        await at('grocery-ask-open').click();
        await at('gro-trip-start').waitFor();
        await see('list');
        await page.locator('button.gro-name').first().click();
        await at('gro-sheet-close').waitFor();
        await see('item');
        await page.keyboard.press('Escape');
        await at('gro-trip-start').click();
        await page.locator('.gro-take').first().click();
        await see('shopping');

        // The device keeps a trip and sends it again, also after the reset: this part starts without one.
        await page.evaluate(() => localStorage.clear());
        await page.goto('about:blank');
        await page.waitForTimeout(500);
        await page.request.post(origin + '/fixture/groceries/shops');
        await page.goto(origin);
        await page.getByRole('button', {name: /^Groceries\b/}).click();
        await page.locator('.gro-good').first().waitFor();
        const chosen = page.locator('.gro-store[aria-pressed="true"]');
        await chosen.waitFor();
        assert.deepEqual(await chosen.evaluate(node => [getComputedStyle(node).backgroundColor, getComputedStyle(node).color]), ['rgb(244, 244, 244)', 'rgb(17, 17, 17)'], name + ' the chosen shop is white');
        await page.locator('.gro-good .gro-count button').first().click();
        await see('front');
        await page.locator('.gro-to').first().click();
        await page.locator('.gro-grid .gro-good').first().waitFor();
        await see('aisle');
        await page.locator('.gro-grid .gro-good-open').first().click({position: {x: 16, y: 16}});
        await page.locator('.gro-good-photo').waitFor();
        await see('product');
        await at('gro-tab-list').click();
        await at('gro-plan-open').click();
        await see('plan');
        await at('gro-shops-open').click();
        await at('gro-shops-close').waitFor();
        await see('shops');

        await page.request.post(origin + '/fixture/groceries/book');
        await page.goto(origin);
        await page.getByRole('button', {name: /^Groceries\b/}).click();
        await at('gro-tab-recipes').click();
        await page.locator('.gro-card').first().waitFor();
        await see('recipes');
        await page.locator('.gro-card').first().click();
        await at('gro-recipe-edit').waitFor();
        await see('recipe');
        await at('gro-recipe-edit').click();
        await at('gro-editor-save').waitFor();
        await see('editor');
        await at('gro-editor-discard').click();
        await at('gro-tab-week').click();
        await page.locator('.gro-dinner').first().waitFor();
        await see('week');
        await page.locator('.gro-dinner:not([data-free])').first().click();
        await at('gro-dinner-close').waitFor();
        await see('dinner');
        assert.deepEqual(wrong, [], name);
        console.log(name + ' ok');
    } finally { await browser.close(); }
}

runWithFixture(async () => {
    if (capture) fs.mkdirSync(capture, {recursive: true});
    for (const [name, engine, options] of profiles.filter(([name]) => !process.env.PROFILE || name.includes(process.env.PROFILE))) await check(name, engine, options);
});
